package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// Media playback requests carry Accept-Encoding: gzip and Range. The media
// capability route must bypass gzip so byte ranges stay intact.
func TestMediaRouteIsExcludedFromGzip(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousMemory, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, database.AutoMigrate(&model.MediaCacheItem{}))
	model.DB, model.LOG_DB = database, database
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMain, previousLog)
		common.MemoryCacheEnabled, common.RedisEnabled = previousMemory, previousRedis
		_ = sqlDB.Close()
	})

	previousConfig := common.GetMediaCacheConfig()
	common.SetMediaCacheConfig(common.MediaCacheConfig{
		Enabled:                true,
		Dir:                    t.TempDir(),
		MaxSizeBytes:           1 << 20,
		RetentionSeconds:       3600,
		CleanupIntervalSeconds: 300,
		HideUpstreamURL:        true,
	})
	t.Cleanup(func() { common.SetMediaCacheConfig(previousConfig) })

	item, err := service.SaveMediaCacheBytes(7, "task-gzip", "video", "", model.MediaCacheSourceTaskArtifact, "video", "video/mp4", []byte("0123456789abcdef"))
	require.NoError(t, err)
	require.NotNil(t, item)
	access, err := service.IssueMediaCacheAccess(item.Id)
	require.NoError(t, err)

	engine := gin.New()
	SetApiRouter(engine)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/%d?access=%s", item.Id, access), nil)
	request.Header.Set("Accept-Encoding", "gzip")
	request.Header.Set("Range", "bytes=0-3")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusPartialContent, recorder.Code)
	assert.Empty(t, recorder.Header().Get("Content-Encoding"))
	assert.Equal(t, "bytes 0-3/16", recorder.Header().Get("Content-Range"))
	assert.Equal(t, "video/mp4", recorder.Header().Get("Content-Type"))
	assert.Equal(t, "default-src 'self'; media-src 'self'", recorder.Header().Get("Content-Security-Policy"))
	assert.Equal(t, "0123", recorder.Body.String())

	downloadRequest := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/%d?access=%s&download=1", item.Id, access), nil)
	downloadRecorder := httptest.NewRecorder()
	engine.ServeHTTP(downloadRecorder, downloadRequest)
	require.Equal(t, http.StatusOK, downloadRecorder.Code)
	assert.Equal(t, fmt.Sprintf("attachment; filename=\"media-%d.mp4\"", item.Id), downloadRecorder.Header().Get("Content-Disposition"))
}
