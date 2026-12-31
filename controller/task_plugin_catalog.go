package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
)

type taskPluginUpstreamModel struct {
	Duration           string            `json:"duration,omitempty"`
	DurationConflict   bool              `json:"duration_conflict,omitempty"`
	DefaultSeconds     int               `json:"default_seconds,omitempty"`
	Options            []meaiccOption    `json:"model_resolutions,omitempty"`
	Parameters         []meaiccParameter `json:"request_parameters,omitempty"`
	ID                 string            `json:"id"`
	Description        string            `json:"description,omitempty"`
	Resolutions        []string          `json:"resolutions"`
	ResolutionSource   string            `json:"resolution_source,omitempty"`
	ResolutionConflict bool              `json:"resolution_conflict,omitempty"`
}

var meaiccDescriptionResolution = regexp.MustCompile(`(?i)([0-9]{3,4})\s*p\b|\b4k\b`)
var meaiccModelResolution = regexp.MustCompile(`(?i)(?:^|[-_])([0-9]{3,4})(?:p)?$|(?:^|[-_])(4k)$`)

type taskPluginUpstreamCatalog struct {
	FetchedAt       int64                     `json:"fetched_at,omitempty"`
	Models          []string                  `json:"models"`
	ModelDetails    []taskPluginUpstreamModel `json:"model_details"`
	MetadataWarning string                    `json:"metadata_warning,omitempty"`
}

// Both reads use the same channel credential. A failed live discovery must not
// masquerade as a successful synchronization of the plugin's local models.
func fetchMeaiccModelCatalog(ctx context.Context, channel *model.Channel) (taskPluginUpstreamCatalog, error) {
	result := taskPluginUpstreamCatalog{}
	key, _, apiErr := channel.GetNextEnabledKey()
	if apiErr != nil {
		return result, fmt.Errorf("upstream model catalog is unavailable")
	}
	body, err := readTaskPluginCatalog(ctx, channel, key, "/v1/models")
	if err != nil {
		return result, err
	}
	result.Models, err = parseOpenAIModelIDs(body)
	if err != nil {
		return result, fmt.Errorf("upstream model catalog has an invalid format")
	}
	body, err = readTaskPluginCatalog(ctx, channel, key, "/api/pricing")
	if err == nil {
		result.ModelDetails, err = parseMeaiccModelDetails(result.Models, body)
	}
	if err != nil {
		result.MetadataWarning = "Upstream parameter instructions could not be fetched; you can enter them manually."
	}
	return result, nil
}

func readTaskPluginCatalog(ctx context.Context, channel *model.Channel, key, path string) ([]byte, error) {
	headers, err := buildFetchModelsHeaders(channel, strings.TrimSpace(key))
	if err != nil {
		return nil, fmt.Errorf("upstream model descriptions are unavailable")
	}
	requestURL := strings.TrimRight(channel.GetBaseURL(), "/") + path
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL, nil)
	if err != nil {
		return nil, fmt.Errorf("upstream model descriptions are unavailable")
	}
	request.Header = headers
	settings := channel.GetSetting()
	client, err := service.GetHttpClientWithProxySettings(settings.Proxy, settings)
	if err != nil {
		return nil, fmt.Errorf("upstream model descriptions are unavailable")
	}
	// Never forward credentials to a redirect target for catalog discovery.
	boundedClient := *client
	boundedClient.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
	response, err := boundedClient.Do(request)
	if err != nil {
		return nil, fmt.Errorf("upstream model descriptions are unavailable")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("upstream model descriptions returned HTTP %d", response.StatusCode)
	}
	const limit = 2 << 20
	body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil || len(body) > limit {
		return nil, fmt.Errorf("upstream model descriptions could not be read")
	}
	return body, nil
}

func parseMeaiccModelDetails(ids []string, body []byte) ([]taskPluginUpstreamModel, error) {
	var catalog struct {
		Success *bool              `json:"success"`
		Data    []meaiccPricingRow `json:"data"`
	}
	if err := common.Unmarshal(body, &catalog); err != nil || catalog.Data == nil || catalog.Success != nil && !*catalog.Success {
		return nil, fmt.Errorf("upstream model descriptions have an invalid format")
	}
	rows := make(map[string]meaiccPricingRow, len(catalog.Data))
	for _, row := range catalog.Data {
		rows[row.Name] = row
	}
	details := make([]taskPluginUpstreamModel, 0, len(ids))
	for _, id := range ids {
		entry := taskPluginUpstreamModel{ID: id, Description: strings.TrimSpace(rows[id].Description), Resolutions: []string{}}
		for _, match := range meaiccDescriptionResolution.FindAllStringSubmatch(entry.Description, -1) {
			resolution := "4k"
			if match[1] != "" {
				height, _ := strconv.Atoi(match[1])
				if height < 144 || height > 4320 {
					continue
				}
				resolution = strconv.Itoa(height) + "p"
				if height == 2160 {
					resolution = "4k"
				}
			}
			if !slices.Contains(entry.Resolutions, resolution) {
				entry.Resolutions = append(entry.Resolutions, resolution)
			}
		}
		if len(entry.Resolutions) > 0 {
			entry.ResolutionSource = "description"
		}
		if match := meaiccModelResolution.FindStringSubmatch(id); match != nil {
			resolution := strings.ToLower(match[2])
			if match[1] != "" {
				height, _ := strconv.Atoi(match[1])
				if height >= 144 && height <= 4320 {
					resolution = strconv.Itoa(height) + "p"
				}
				if height == 2160 {
					resolution = "4k"
				}
			}
			if resolution != "" {
				entry.ResolutionConflict = len(entry.Resolutions) > 0 && !slices.Contains(entry.Resolutions, resolution)
				if len(entry.Resolutions) == 0 {
					entry.Resolutions = append(entry.Resolutions, resolution)
					entry.ResolutionSource = "model_name"
				}
			}
		}
		entry.applyParameters(rows[id])
		details = append(details, entry)
	}
	return details, nil
}
