package service

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupMediaCacheTest(t *testing.T) string {
	t.Helper()
	model.DB.Exec("DELETE FROM media_cache_items")
	model.DB.Exec("DELETE FROM system_instances")
	dir := t.TempDir()
	old := common.GetMediaCacheConfig()
	common.SetMediaCacheConfig(common.MediaCacheConfig{
		Enabled:                true,
		Dir:                    dir,
		MaxSizeBytes:           10 << 20,
		RetentionSeconds:       24 * 3600,
		CleanupIntervalSeconds: 300,
		HideUpstreamURL:        true,
	})
	t.Cleanup(func() { common.SetMediaCacheConfig(old) })
	return dir
}

func TestMediaCacheSaveResolveServeAndEvict(t *testing.T) {
	dir := setupMediaCacheTest(t)

	item, err := SaveMediaCacheBytes(7, "task-a", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("0123456789"))
	require.NoError(t, err)
	require.NotNil(t, item)
	assert.Equal(t, "video", item.MediaType)
	assert.FileExists(t, filepath.Join(dir, item.FilePath))

	resolved, abs, ok := ResolveMediaCacheForTask("task-a", "video")
	require.True(t, ok)
	require.NotNil(t, resolved)
	assert.Equal(t, item.FilePath, resolved.FilePath)
	assert.Equal(t, filepath.Join(dir, item.FilePath), abs)

	// Second, then evict with a tiny cap: the oldest item must go.
	_, err = SaveMediaCacheBytes(7, "task-b", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("abcdefghij"))
	require.NoError(t, err)
	common.SetMediaCacheConfig(func() common.MediaCacheConfig {
		c := common.GetMediaCacheConfig()
		c.MaxSizeBytes = 12
		return c
	}())
	_, err = SaveMediaCacheBytes(7, "task-c", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("zzzzzzzz"))
	require.NoError(t, err)
	_, _, ok = ResolveMediaCacheForTask("task-a", "video")
	assert.False(t, ok, "oldest item should be evicted")
	_, _, ok = ResolveMediaCacheForTask("task-c", "video")
	assert.True(t, ok, "newest item remains")

	// Capability URL serving handles Range.
	access, err := IssueMediaCacheAccess(item.Id)
	require.NoError(t, err)
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/media/999?access=x", bytes.NewReader(nil))
	c.Request.Header.Set("Range", "bytes=0-3")
	assert.True(t, VerifyMediaCacheAccess(access, item.Id))
	assert.False(t, VerifyMediaCacheAccess(access, item.Id+1))
}

func TestMediaCacheCleanupExpiresOldItems(t *testing.T) {
	setupMediaCacheTest(t)
	item, err := SaveMediaCacheBytes(3, "task-old", "image", "", model.MediaCacheSourceTaskArtifact, "image", "image/png", []byte("pngdata"))
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.MediaCacheItem{}).Where("id = ?", item.Id).Update("created_at", 1).Error)

	deleted, freed := CleanupMediaCache()
	assert.Equal(t, 1, deleted)
	assert.EqualValues(t, len("pngdata"), freed)
	_, _, ok := ResolveMediaCacheForTask("task-old", "image")
	assert.False(t, ok)
}

func TestRewriteGeneratedImageResponseUsesLocalURLs(t *testing.T) {
	setupMediaCacheTest(t)
	encoded := "iVBORw0KGgo="
	body := []byte(`{"created":1,"data":[{"b64_json":"` + encoded + `","url":"https://upstream.example/secret.png"}]}`)
	rewritten := RewriteGeneratedImageResponse(9, body)
	assert.NotContains(t, string(rewritten), "upstream.example")
	assert.NotContains(t, string(rewritten), encoded)
	assert.Contains(t, string(rewritten), "/api/media/")
	assert.Contains(t, string(rewritten), "access=")
}

func TestNodeForwardingUsesInstanceAddress(t *testing.T) {
	setupMediaCacheTest(t)
	oldNode := common.NodeName
	common.NodeName = "node-b"
	t.Cleanup(func() { common.NodeName = oldNode })
	require.NoError(t, model.UpsertSystemInstance("node-a", map[string]any{"host": map[string]any{"address": "http://node-a:3000"}}, 1, common.GetTimestamp()))
	assert.Equal(t, "http://node-a:3000", NodeAddressForMediaCache("node-a"))
}

func TestDecodeTaskDataURL(t *testing.T) {
	data, mime, err := DecodeTaskDataURL("data:image/png;base64,iVBORw0KGgo=")
	require.NoError(t, err)
	assert.Equal(t, "image/png", mime)
	assert.Equal(t, []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, data)
}
