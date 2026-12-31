package controller

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// Discovery data can be much larger than plugin settings. Keep it out of the
// request path and scope snapshots to the bound channel and upstream address.
func meaiccCatalog(ctx context.Context, channel *model.Channel, savedOnly bool) (taskPluginUpstreamCatalog, error) {
	dir := common.GetEnvOrDefaultString("MEAICC_CATALOG_DIR", "data/meaicc")
	endpoint := sha256.Sum256([]byte(channel.GetBaseURL()))
	path := filepath.Join(dir, fmt.Sprintf("%d-%x.json", channel.Id, endpoint[:12]))
	previous := taskPluginUpstreamCatalog{Models: []string{}, ModelDetails: []taskPluginUpstreamModel{}}
	data, err := os.ReadFile(path)
	if err == nil {
		err = common.Unmarshal(data, &previous)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) && savedOnly {
		return taskPluginUpstreamCatalog{}, fmt.Errorf("Could not read the saved model list")
	}
	if savedOnly {
		return previous, nil
	}
	catalog, err := fetchMeaiccModelCatalog(ctx, channel)
	if err != nil {
		return catalog, err
	}
	byID := make(map[string]taskPluginUpstreamModel)
	for _, detail := range previous.ModelDetails {
		byID[detail.ID] = detail
	}
	if catalog.MetadataWarning != "" {
		for _, id := range catalog.Models {
			if row, ok := byID[id]; ok {
				catalog.ModelDetails = append(catalog.ModelDetails, row)
			}
		}
	} else {
		// Some gateways omit individual pricing rows even on a successful read.
		for i, row := range catalog.ModelDetails {
			if old, ok := byID[row.ID]; ok && row.Description == "" && len(row.Parameters) == 0 && len(row.Options) == 0 {
				catalog.ModelDetails[i] = old
			}
		}
	}
	catalog.FetchedAt = time.Now().Unix()
	if err := saveMeaiccCatalog(path, catalog); err != nil {
		return taskPluginUpstreamCatalog{}, fmt.Errorf("Could not save the upstream model list")
	}
	return catalog, nil
}

func saveMeaiccCatalog(path string, catalog taskPluginUpstreamCatalog) error {
	data, err := common.Marshal(catalog)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".catalog-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), path)
}
