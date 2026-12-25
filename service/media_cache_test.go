package service

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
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
	assert.Equal(t, fmt.Sprintf("%x", sha256.Sum256([]byte("0123456789"))), item.FileHash)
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

func TestMediaCacheLegacyItemBackfillsFileHash(t *testing.T) {
	setupMediaCacheTest(t)
	item, err := SaveMediaCacheBytes(7, "task-legacy", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("legacy-bytes"))
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.MediaCacheItem{}).Where("id = ?", item.Id).Update("file_hash", "").Error)
	item.FileHash = ""

	expectedHash := fmt.Sprintf("%x", sha256.Sum256([]byte("legacy-bytes")))
	assert.Equal(t, expectedHash, MediaCacheItemRef(item))

	stored, err := model.GetMediaCacheItemById(item.Id)
	require.NoError(t, err)
	assert.Equal(t, expectedHash, stored.FileHash)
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

func TestMediaCacheCleanupKeepsFilesWhenDirIsRelative(t *testing.T) {
	model.DB.Exec("DELETE FROM media_cache_items")
	cwd, err := os.Getwd()
	require.NoError(t, err)
	dir, err := os.MkdirTemp(cwd, "media-cache-relative-")
	require.NoError(t, err)
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	old := common.GetMediaCacheConfig()
	common.SetMediaCacheConfig(common.MediaCacheConfig{
		Enabled:                true,
		Dir:                    filepath.Base(dir),
		MaxSizeBytes:           10 << 20,
		RetentionSeconds:       24 * 3600,
		CleanupIntervalSeconds: 300,
		HideUpstreamURL:        true,
	})
	t.Cleanup(func() { common.SetMediaCacheConfig(old) })

	_, err = SaveMediaCacheBytes(7, "task-relative-dir", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("video-bytes"))
	require.NoError(t, err)
	strayPath := filepath.Join(dir, "stray.bin")
	require.NoError(t, os.WriteFile(strayPath, []byte("stray"), 0o600))

	CleanupMediaCache()

	_, abs, ok := ResolveMediaCacheForTask("task-relative-dir", "video")
	require.True(t, ok, "cached media recorded in the database must be kept")
	assert.FileExists(t, abs)
	assert.NoFileExists(t, strayPath, "unreferenced files should still be removed")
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

func TestAttachMediaCacheToLogsLinksCachedTaskMedia(t *testing.T) {
	setupMediaCacheTest(t)
	previousPublicAddress := system_setting.TaskPublicAddress
	system_setting.TaskPublicAddress = "https://gateway.example"
	t.Cleanup(func() { system_setting.TaskPublicAddress = previousPublicAddress })

	item, err := SaveMediaCacheBytes(7, "task-cached", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("video-bytes"))
	require.NoError(t, err)
	require.NotNil(t, item)

	logs := []*model.Log{
		{Id: 10, Other: `{"task_id":"task-cached","is_task":true}`},
		{Id: 11, Other: `{"task_id":"task-not-cached","is_task":true}`},
		{Id: 12, Other: `{"media_urls":["https://old.example/media"]}`},
	}
	AttachMediaCacheToLogs(logs)

	var other map[string]any
	require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &other))
	assert.Equal(t, "task-cached", other["task_id"], "existing log metadata is preserved")
	require.Contains(t, other, "media_items")
	items, ok := other["media_items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 1)
	entry, ok := items[0].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "video", entry["type"])
	assert.Contains(t, entry["url"], "/api/media/"+fmt.Sprintf("%x", sha256.Sum256([]byte("video-bytes"))))
	assert.Equal(t, []any{entry["url"]}, other["media_urls"])

	assert.NotContains(t, logs[1].Other, "media_items", "uncached tasks are left untouched")
	assert.Equal(t, `{"media_urls":["https://old.example/media"]}`, logs[2].Other)
}

func TestAttachMediaCacheToLogsUsesRelativeURLWithoutPublicAddress(t *testing.T) {
	setupMediaCacheTest(t)
	previousPublicAddress := system_setting.TaskPublicAddress
	previousServerAddress := system_setting.ServerAddress
	system_setting.TaskPublicAddress = ""
	system_setting.ServerAddress = ""
	t.Cleanup(func() {
		system_setting.TaskPublicAddress = previousPublicAddress
		system_setting.ServerAddress = previousServerAddress
	})

	item, err := SaveMediaCacheBytes(7, "task-relative", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("video-bytes"))
	require.NoError(t, err)
	require.NotNil(t, item)

	logs := []*model.Log{{Id: 20, Other: `{"task_id":"task-relative"}`}}
	AttachMediaCacheToLogs(logs)

	var other map[string]any
	require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &other))
	require.Contains(t, other, "media_items")
	items, ok := other["media_items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 1)
	entry, ok := items[0].(map[string]any)
	require.True(t, ok)
	entryURL, ok := entry["url"].(string)
	require.True(t, ok)
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte("video-bytes")))
	assert.Equal(t, fmt.Sprintf("/api/media/%s?access=", hash), entryURL[:len(fmt.Sprintf("/api/media/%s?access=", hash))])
}
