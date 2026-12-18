package service

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const MediaCacheURLsContextKey = "media_cache_urls"

// RewriteGeneratedImageResponseForRequest rewrites and records local media URLs on the request context.
func RewriteGeneratedImageResponseForRequest(c *gin.Context, userId int, body []byte) []byte {
	rewritten := RewriteGeneratedImageResponse(userId, body)
	if c == nil || len(rewritten) == 0 {
		return rewritten
	}
	urls := extractMediaCacheURLs(rewritten)
	if len(urls) > 0 {
		c.Set(MediaCacheURLsContextKey, urls)
	}
	return rewritten
}

func extractMediaCacheURLs(body []byte) []string {
	var payload map[string]any
	if err := common.Unmarshal(body, &payload); err != nil {
		return nil
	}
	data, _ := payload["data"].([]any)
	urls := make([]string, 0, len(data))
	for _, entry := range data {
		item, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		if u, ok := item["media_url"].(string); ok && u != "" {
			urls = append(urls, u)
			continue
		}
		if u, ok := item["url"].(string); ok && strings.HasPrefix(u, "/api/media/") {
			urls = append(urls, u)
		}
	}
	return urls
}

// RewriteGeneratedImageResponse caches generated images from an OpenAI Images
// JSON response and, when hide_upstream_url is enabled, rewrites the payload so
// clients only see local capability URLs (upstream URLs are removed). The
// function is best-effort: on any non-image payload it returns the input body.
func RewriteGeneratedImageResponse(userId int, body []byte) []byte {
	if !common.IsMediaCacheEnabled() || len(body) == 0 {
		return body
	}
	var payload map[string]any
	if err := common.Unmarshal(body, &payload); err != nil {
		return body
	}
	data, _ := payload["data"].([]any)
	if len(data) == 0 {
		return body
	}
	hideUpstream := common.GetMediaCacheConfig().HideUpstreamURL
	changed := false
	for i, entry := range data {
		item, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		if b64, ok := item["b64_json"].(string); ok && strings.TrimSpace(b64) != "" {
			cached, err := cacheGeneratedImageB64(userId, i, b64)
			if err != nil || cached == nil {
				continue
			}
			if hideUpstream {
				delete(item, "b64_json")
				item["url"] = MediaCacheItemURL(cached)
				item["media_url"] = MediaCacheItemURL(cached)
				changed = true
			}
			continue
		}
		rawURL, _ := item["url"].(string)
		if strings.TrimSpace(rawURL) == "" {
			continue
		}
		cached, err := cacheGeneratedImageURL(userId, i, rawURL)
		if err != nil || cached == nil {
			if hideUpstream {
				delete(item, "url")
				changed = true
			}
			continue
		}
		if hideUpstream {
			item["url"] = MediaCacheItemURL(cached)
			item["media_url"] = MediaCacheItemURL(cached)
			delete(item, "b64_json")
			changed = true
		}
	}
	if !changed {
		return body
	}
	payload["data"] = data
	encoded, err := common.Marshal(payload)
	if err != nil {
		return body
	}
	return encoded
}

func cacheGeneratedImageB64(userId int, index int, b64 string) (*model.MediaCacheItem, error) {
	data, mimeType, err := decodeBase64MediaValue(b64)
	if err != nil || len(data) == 0 {
		return nil, err
	}
	taskId := fmt.Sprintf("image-%d-%d-%d", userId, time.Now().UnixNano(), index)
	return SaveMediaCacheBytes(userId, taskId, "image", "", model.MediaCacheSourceImageResponse, "image", mimeType, data)
}

func cacheGeneratedImageURL(userId int, index int, rawURL string) (*model.MediaCacheItem, error) {
	if err := ValidateSSRFProtectedFetchURL(rawURL); err != nil {
		return nil, err
	}
	taskId := fmt.Sprintf("image-%d-%d-%d", userId, time.Now().UnixNano(), index)
	return SaveMediaCacheFromURL(context.Background(), GetSSRFProtectedHTTPClient(), userId, taskId, "image", model.MediaCacheSourceImageResponse, "image", rawURL)
}

func decodeBase64MediaValue(data string) ([]byte, string, error) {
	if strings.HasPrefix(data, "data:") {
		return DecodeTaskDataURL(data)
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(data))
	if err != nil {
		return nil, "", err
	}
	return raw, http.DetectContentType(raw), nil
}

// CacheMidjourneyImage caches a Midjourney result image and returns the new
// capability URL, or "" when caching is disabled or fails.
func CacheMidjourneyImage(userId int, mjId string, rawURL string) (string, error) {
	if !common.IsMediaCacheEnabled() || strings.TrimSpace(rawURL) == "" {
		return "", nil
	}
	if err := ValidateSSRFProtectedFetchURL(rawURL); err != nil {
		return "", err
	}
	item, err := SaveMediaCacheFromURL(context.Background(), GetSSRFProtectedHTTPClient(), userId, mjId, "image", model.MediaCacheSourceMidjourney, "image", rawURL)
	if err != nil || item == nil {
		return "", err
	}
	return MediaCacheItemURL(item), nil
}
