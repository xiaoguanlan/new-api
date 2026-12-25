package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// MediaCacheContent serves a locally cached media item by capability URL. The
// path segment is the file's SHA-256 hash; numeric item ids remain accepted for
// URLs issued before hash addressing.
func MediaCacheContent(c *gin.Context) {
	item, ok := resolveMediaCacheItem(
		c.Param("item_ref"),
		c.Query(service.MediaCacheAccessQueryParameter),
	)
	if !ok {
		writeMediaCacheNotFound(c)
		return
	}
	if strings.TrimSpace(c.Query("download")) == "1" {
		ext := strings.ToLower(filepath.Ext(item.FilePath))
		if ext == "" || len(ext) > 10 {
			ext = ".bin"
		}
		name := item.FileHash
		if name == "" {
			name = strconv.Itoa(item.Id)
		}
		c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=\"media-%s%s\"", name, ext))
	}
	if service.ProxyMediaCacheRequest(c, item) {
		return
	}
	if err := service.ServeMediaCacheItem(c, item); err != nil {
		writeMediaCacheNotFound(c)
	}
}

// InternalMediaCacheContent is the node-to-node forwarding endpoint used by
// ProxyMediaCacheRequest; it authenticates with the same item capability.
func InternalMediaCacheContent(c *gin.Context) {
	item, ok := resolveMediaCacheItem(
		c.Param("item_ref"),
		c.Query(service.MediaCacheAccessQueryParameter),
	)
	if !ok || item.NodeName != common.NodeName {
		writeMediaCacheNotFound(c)
		return
	}
	if err := service.ServeMediaCacheItem(c, item); err != nil {
		writeMediaCacheNotFound(c)
	}
}

func resolveMediaCacheItem(ref, access string) (*model.MediaCacheItem, bool) {
	ref = strings.TrimSpace(ref)
	if id, err := parsePositiveInt(ref); err == nil {
		if !service.VerifyMediaCacheAccess(access, id) {
			return nil, false
		}
		item, err := model.GetMediaCacheItemById(id)
		if err != nil || item == nil {
			return nil, false
		}
		return item, true
	}
	hash := strings.ToLower(ref)
	if !service.IsMediaCacheFileHash(hash) {
		return nil, false
	}
	items, err := model.GetMediaCacheItemsByFileHash(hash)
	if err != nil {
		return nil, false
	}
	for _, item := range items {
		if item == nil {
			continue
		}
		if service.VerifyMediaCacheAccess(access, item.Id) {
			return item, true
		}
	}
	return nil, false
}

func writeMediaCacheNotFound(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.JSON(http.StatusNotFound, gin.H{
		"success": false,
		"message": "Media not found",
	})
}

// CacheTaskArtifactsAfterCompletion eagerly downloads video/image/audio task
// artifacts into the local media cache when the task reaches SUCCESS. It is
// best-effort: failures never affect task settlement.
func CacheTaskArtifactsAfterCompletion(task *model.Task) {
	if task == nil || !common.IsMediaCacheEnabled() || task.Status != model.TaskStatusSuccess || !taskHasPluginExecution(task) || !task.ResultRetrievable() {
		return
	}
	go func() {
		artifacts, err := projectTaskArtifacts(task)
		if err != nil || len(artifacts) == 0 {
			return
		}
		adaptor, err := initTaskArtifactAdaptor(task)
		if err != nil {
			return
		}
		provider, ok := adaptor.(relaychannel.TaskContentRequestProvider)
		if !ok {
			return
		}
		for _, artifact := range artifacts {
			if artifact.Type != "video" && artifact.Type != "image" && artifact.Type != "audio" {
				continue
			}
			if _, _, ok := service.ResolveMediaCacheForTask(task.TaskID, artifact.Key); ok {
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			descriptor, buildErr := provider.BuildContentRequest(ctx, task, artifact.Key, relaychannel.TaskArtifactClientRequest{Method: http.MethodGet})
			if buildErr != nil || descriptor == nil {
				cancel()
				continue
			}
			cacheTaskArtifactDescriptor(ctx, task, artifact, descriptor)
			cancel()
		}
	}()
}

func cacheTaskArtifactDescriptor(ctx context.Context, task *model.Task, artifact relaychannel.TaskArtifact, descriptor *relaychannel.TaskContentRequest) {
	rawURL := strings.TrimSpace(descriptor.URL)
	if rawURL == "" {
		return
	}
	if strings.HasPrefix(rawURL, "data:") {
		if data, mimeType, err := decodeTaskDataURLMedia(rawURL); err == nil && len(data) > 0 {
			_, _ = service.SaveMediaCacheBytes(task.UserId, task.TaskID, artifact.Key, "", model.MediaCacheSourceTaskArtifact, artifact.Type, mimeType, data)
		}
		return
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return
	}
	for name, value := range descriptor.Headers {
		req.Header.Set(name, value)
	}
	channel, err := model.CacheGetChannel(task.ChannelId)
	if err != nil {
		return
	}
	setting := channel.GetSetting()
	client := service.GetSSRFProtectedHTTPClient()
	if proxy := strings.TrimSpace(setting.Proxy); proxy != "" {
		if c, proxyErr := service.GetHttpClientWithProxySettings(proxy, setting); proxyErr == nil && c != nil {
			client = c
		}
	}
	resp, err := client.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return
	}
	mimeType := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
	mediaType := detectMediaTypeFromArtifact(artifact.Type, mimeType)
	if _, err := service.SaveMediaCacheItemStream(ctx, task.UserId, task.TaskID, artifact.Key, "", model.MediaCacheSourceTaskArtifact, mediaType, mimeType, io.LimitReader(resp.Body, common.GetMediaCacheConfig().MaxSizeBytes)); err != nil {
		logger.LogWarn(ctx, common.LogText("failed to cache task artifact %s/%s: %s", task.TaskID, artifact.Key, err.Error()))
	}
}

func decodeTaskDataURLMedia(dataURL string) ([]byte, string, error) {
	return service.DecodeTaskDataURL(dataURL)
}

func detectMediaTypeFromArtifact(artifactType, mimeType string) string {
	switch strings.ToLower(artifactType) {
	case "video", "audio", "image", "file":
		return strings.ToLower(artifactType)
	}
	lower := strings.ToLower(mimeType)
	switch {
	case strings.HasPrefix(lower, "video/"):
		return "video"
	case strings.HasPrefix(lower, "audio/"):
		return "audio"
	case strings.HasPrefix(lower, "image/"):
		return "image"
	}
	return "file"
}

func parsePositiveInt(value string) (int, error) {
	id, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || id <= 0 {
		return 0, errors.New("invalid id")
	}
	return id, nil
}

// CacheTaskArtifactProxyResponse stores bytes returned by the task media proxy
// so subsequent reads are served from local disk.
func CacheTaskArtifactProxyResponse(c *gin.Context, task *model.Task, artifactKey string, data []byte, contentType string) {
	if task == nil || len(data) == 0 || !common.IsMediaCacheEnabled() {
		return
	}
	if artifactKey == "" {
		artifactKey = "video"
	}
	mimeType := strings.TrimSpace(strings.Split(contentType, ";")[0])
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = service.MediaCacheMimeFromData(data, artifactKey)
	}
	mediaType := detectMediaTypeFromArtifact("", mimeType)
	if _, err := service.SaveMediaCacheBytes(task.UserId, task.TaskID, artifactKey, "", model.MediaCacheSourceTaskArtifact, mediaType, mimeType, data); err != nil {
		logger.LogWarn(c, common.LogText("failed to cache proxied task artifact %s/%s: %s", task.TaskID, artifactKey, err.Error()))
	}
}
