package model

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// legacyMediaCacheItem mirrors media_cache_items before file_hash was added.
type legacyMediaCacheItem struct {
	Id          int    `json:"id"`
	UserId      int    `json:"user_id" gorm:"index;index:idx_media_cache_user_time,priority:1"`
	TaskId      string `json:"task_id" gorm:"type:varchar(191);index:index_media_cache_task_key,priority:1"`
	ArtifactKey string `json:"artifact_key" gorm:"type:varchar(128);index:index_media_cache_task_key,priority:2"`
	LogId       int    `json:"log_id" gorm:"index"`
	Source      string `json:"source" gorm:"type:varchar(32);index"`
	MediaType   string `json:"media_type" gorm:"type:varchar(16);index"`
	MimeType    string `json:"mime_type" gorm:"type:varchar(128)"`
	FilePath    string `json:"file_path" gorm:"type:varchar(512)"`
	SizeBytes   int64  `json:"size_bytes"`
	NodeName    string `json:"node_name" gorm:"type:varchar(128);index"`
	CreatedAt   int64  `json:"created_at" gorm:"bigint;index;index:idx_media_cache_user_time,priority:2"`
}

func verifyMediaCacheSchemaMigration(t *testing.T, db *gorm.DB) {
	t.Helper()
	versionQuery := "SELECT version()"
	if db.Dialector.Name() == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("%s version: %s", db.Dialector.Name(), version)

	table := fmt.Sprintf("mc_migration_%d", time.Now().UnixNano())
	t.Cleanup(func() { _ = db.Table(table).Migrator().DropTable(table) })

	freshDB := db.Table(table)
	require.NoError(t, freshDB.AutoMigrate(&MediaCacheItem{}))
	require.NoError(t, freshDB.AutoMigrate(&MediaCacheItem{}))
	require.True(t, freshDB.Migrator().HasColumn(&MediaCacheItem{}, "file_hash"))
	require.True(t, freshDB.Migrator().HasIndex(&MediaCacheItem{}, "FileHash"))
	require.NoError(t, freshDB.Create(&MediaCacheItem{
		UserId: 1, TaskId: "fresh-task", ArtifactKey: "video", MimeType: "video/mp4",
		FileHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		FilePath: "tasks/fresh/video.mp4", SizeBytes: 4, MediaType: "video", Source: MediaCacheSourceTaskArtifact,
	}).Error)
	var fresh MediaCacheItem
	require.NoError(t, freshDB.Where("file_hash = ?", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").First(&fresh).Error)
	require.Equal(t, "fresh-task", fresh.TaskId)
	require.NoError(t, freshDB.Migrator().DropTable(table))

	upgradeDB := db.Table(table)
	require.NoError(t, upgradeDB.AutoMigrate(&legacyMediaCacheItem{}))
	require.False(t, upgradeDB.Migrator().HasColumn(&MediaCacheItem{}, "file_hash"))
	legacy := legacyMediaCacheItem{
		UserId: 7, TaskId: "legacy-task", ArtifactKey: "video", LogId: 3,
		Source: MediaCacheSourceTaskArtifact, MediaType: "video", MimeType: "video/mp4",
		FilePath: "tasks/legacy/video.mp4", SizeBytes: 5, NodeName: "node", CreatedAt: 123,
	}
	require.NoError(t, upgradeDB.Create(&legacy).Error)
	require.NoError(t, upgradeDB.AutoMigrate(&MediaCacheItem{}))
	require.NoError(t, upgradeDB.AutoMigrate(&MediaCacheItem{}))
	require.True(t, upgradeDB.Migrator().HasColumn(&MediaCacheItem{}, "file_hash"))
	require.True(t, upgradeDB.Migrator().HasIndex(&MediaCacheItem{}, "FileHash"))
	var saved MediaCacheItem
	require.NoError(t, upgradeDB.First(&saved, legacy.Id).Error)
	require.Equal(t, legacy.TaskId, saved.TaskId)
	require.Equal(t, legacy.FilePath, saved.FilePath)
	require.Equal(t, legacy.CreatedAt, saved.CreatedAt)
	require.Empty(t, saved.FileHash)
}

func TestMediaCacheMigration(t *testing.T) {
	t.Run("sqlite", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "media-cache-migration.db")), &gorm.Config{})
		require.NoError(t, err)
		sqlDB, err := db.DB()
		require.NoError(t, err)
		t.Cleanup(func() { _ = sqlDB.Close() })
		verifyMediaCacheSchemaMigration(t, db)
	})

	t.Run("mysql", func(t *testing.T) {
		dsn := os.Getenv("TEST_MYSQL_DSN")
		if dsn == "" {
			t.Skip("TEST_MYSQL_DSN is not configured")
		}
		db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
		require.NoError(t, err)
		sqlDB, err := db.DB()
		require.NoError(t, err)
		t.Cleanup(func() { _ = sqlDB.Close() })
		verifyMediaCacheSchemaMigration(t, db)
	})

	t.Run("postgres", func(t *testing.T) {
		dsn := os.Getenv("TEST_POSTGRES_DSN")
		if dsn == "" {
			t.Skip("TEST_POSTGRES_DSN is not configured")
		}
		db, err := gorm.Open(postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true}), &gorm.Config{})
		require.NoError(t, err)
		sqlDB, err := db.DB()
		require.NoError(t, err)
		t.Cleanup(func() { _ = sqlDB.Close() })
		verifyMediaCacheSchemaMigration(t, db)
	})
}
