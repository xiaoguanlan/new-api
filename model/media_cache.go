package model

import (
	"github.com/QuantumNous/new-api/common"
)

const (
	MediaCacheSourceTaskArtifact  = "task_artifact"
	MediaCacheSourceImageResponse = "image_response"
	MediaCacheSourceMidjourney    = "midjourney"
	MediaCacheSourceVideoProxy    = "video_proxy"
)

// MediaCacheItem tracks one locally cached media file. FilePath is relative to
// the configured media cache directory so the directory can be moved without
// rewriting rows.
type MediaCacheItem struct {
	Id          int    `json:"id"`
	UserId      int    `json:"user_id" gorm:"index;index:idx_media_cache_user_time,priority:1"`
	TaskId      string `json:"task_id" gorm:"type:varchar(191);index:index_media_cache_task_key,priority:1"`
	ArtifactKey string `json:"artifact_key" gorm:"type:varchar(128);index:index_media_cache_task_key,priority:2"`
	LogId       int    `json:"log_id" gorm:"index"`
	Source      string `json:"source" gorm:"type:varchar(32);index"`
	MediaType   string `json:"media_type" gorm:"type:varchar(16);index"`
	MimeType    string `json:"mime_type" gorm:"type:varchar(128)"`
	FileHash    string `json:"file_hash" gorm:"type:varchar(64);index"`
	FilePath    string `json:"file_path" gorm:"type:varchar(512)"`
	SizeBytes   int64  `json:"size_bytes"`
	NodeName    string `json:"node_name" gorm:"type:varchar(128);index"`
	CreatedAt   int64  `json:"created_at" gorm:"bigint;index;index:idx_media_cache_user_time,priority:2"`
}

func (MediaCacheItem) TableName() string {
	return "media_cache_items"
}

func GetMediaCacheItemByTask(taskId string, artifactKey string) (*MediaCacheItem, error) {
	var item MediaCacheItem
	err := DB.Where("task_id = ? AND artifact_key = ?", taskId, artifactKey).First(&item).Error
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func GetMediaCacheItemById(id int) (*MediaCacheItem, error) {
	var item MediaCacheItem
	if err := DB.First(&item, id).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func GetMediaCacheItemsByFileHash(fileHash string) ([]*MediaCacheItem, error) {
	if fileHash == "" {
		return nil, nil
	}
	var items []*MediaCacheItem
	err := DB.Where("file_hash = ?", fileHash).Order("id asc").Find(&items).Error
	return items, err
}

func CreateMediaCacheItem(item *MediaCacheItem) error {
	if item.CreatedAt == 0 {
		item.CreatedAt = common.GetTimestamp()
	}
	return DB.Create(item).Error
}

func UpdateMediaCacheItem(item *MediaCacheItem) error {
	return DB.Save(item).Error
}

func UpdateMediaCacheItemFileHash(id int, fileHash string) error {
	return DB.Model(&MediaCacheItem{}).Where("id = ?", id).Update("file_hash", fileHash).Error
}

func DeleteMediaCacheItemsByTask(taskId string) error {
	return DB.Where("task_id = ?", taskId).Delete(&MediaCacheItem{}).Error
}

// ListMediaCacheItemsBefore returns items created before cutoff, oldest first.
func ListMediaCacheItemsBefore(cutoff int64, limit int) ([]*MediaCacheItem, error) {
	var items []*MediaCacheItem
	if limit <= 0 {
		limit = 500
	}
	err := DB.Where("created_at < ?", cutoff).Order("created_at asc, id asc").Limit(limit).Find(&items).Error
	return items, err
}

// ListMediaCacheItemsByTasks returns all cached items for the given task ids,
// ordered oldest first so the first artifact stays first.
func ListMediaCacheItemsByTasks(taskIds []string) ([]*MediaCacheItem, error) {
	if len(taskIds) == 0 {
		return nil, nil
	}
	var items []*MediaCacheItem
	err := DB.Where("task_id IN ?", taskIds).Order("id asc").Find(&items).Error
	return items, err
}

// ListMediaCacheItemsOldest returns oldest items for size-based eviction.
func ListMediaCacheItemsOldest(limit int) ([]*MediaCacheItem, error) {
	var items []*MediaCacheItem
	if limit <= 0 {
		limit = 500
	}
	err := DB.Order("created_at asc, id asc").Limit(limit).Find(&items).Error
	return items, err
}

func SumMediaCacheSize() (int64, error) {
	var total int64
	err := DB.Model(&MediaCacheItem{}).Select("COALESCE(SUM(size_bytes), 0)").Scan(&total).Error
	return total, err
}

func CountMediaCacheItems() (int64, error) {
	var count int64
	err := DB.Model(&MediaCacheItem{}).Count(&count).Error
	return count, err
}

// DeleteMediaCacheItemByPath removes a row identified by its relative path.
func DeleteMediaCacheItemByPath(filePath string) error {
	return DB.Where("file_path = ?", filePath).Delete(&MediaCacheItem{}).Error
}
