package setting

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// MediaCacheSetting controls the local cache of generated videos, images and
// audio so user record views can read local files instead of upstream URLs.
type MediaCacheSetting struct {
	Enabled bool   `json:"enabled"`
	Dir     string `json:"dir"`
	// MaxSizeGB is the cache space cap in GiB (e.g. 10 for 10G).
	MaxSizeGB float64 `json:"max_size_gb"`
	// RetentionHours is how long cached files are kept (default 24h).
	RetentionHours float64 `json:"retention_hours"`

	// CacheUpstreamURLs controls whether generated image/video responses may
	// keep upstream URLs. Disabled by default: response URLs are rewritten to
	// local paths so upstream addresses are never exposed to clients.
	HideUpstreamURL bool `json:"hide_upstream_url"`
}

var mediaCacheSetting = MediaCacheSetting{
	Enabled:         false,
	Dir:             "",
	MaxSizeGB:       10,
	RetentionHours:  24,
	HideUpstreamURL: true,
}

func init() {
	config.GlobalConfig.Register("media_cache_setting", &mediaCacheSetting)
	syncMediaCacheSetting()
}

// GetMediaCacheSetting returns a copy of the current media cache setting.
func GetMediaCacheSetting() MediaCacheSetting {
	return mediaCacheSetting
}

func (s MediaCacheSetting) EffectiveDir() string {
	dir := strings.TrimSpace(s.Dir)
	if dir != "" {
		return dir
	}
	return filepath.Join("data", "media-cache")
}

func (s MediaCacheSetting) MaxSizeBytes() int64 {
	gb := s.MaxSizeGB
	if gb <= 0 {
		return 0
	}
	return int64(gb * 1024 * 1024 * 1024)
}

func (s MediaCacheSetting) RetentionSeconds() int64 {
	hours := s.RetentionHours
	if hours <= 0 {
		return 0
	}
	return int64(hours * 3600)
}

// syncMediaCacheSetting publishes the setting to common for service readers.
func syncMediaCacheSetting() {
	s := mediaCacheSetting
	common.SetMediaCacheConfig(common.MediaCacheConfig{
		Enabled:                s.Enabled,
		Dir:                    s.EffectiveDir(),
		MaxSizeBytes:           s.MaxSizeBytes(),
		RetentionSeconds:       s.RetentionSeconds(),
		CleanupIntervalSeconds: 300,
		HideUpstreamURL:        s.HideUpstreamURL,
	})
}

// UpdateAndSync is called after options are reloaded from the database.
func UpdateAndSync() {
	syncMediaCacheSetting()
}

// ValidateMediaCacheOption validates persisted option values before save.
func ValidateMediaCacheOption(key, value string) error {
	switch key {
	case "media_cache_setting.enabled", "media_cache_setting.hide_upstream_url":
		if _, err := strconv.ParseBool(strings.TrimSpace(value)); err != nil {
			return errors.New(key + " must be a boolean")
		}
	case "media_cache_setting.dir":
		if strings.TrimSpace(value) != value {
			return errors.New("media cache directory must not contain surrounding whitespace")
		}
		if strings.ContainsRune(value, 0) {
			return errors.New("media cache directory is invalid")
		}
		if value != "" {
			if info, err := os.Stat(value); err == nil && !info.IsDir() {
				return errors.New("media cache path must be a directory")
			}
		}
	case "media_cache_setting.max_size_gb":
		number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || number <= 0 {
			return errors.New("media_cache_setting.max_size_gb must be a number greater than 0")
		}
	case "media_cache_setting.retention_hours":
		number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || number <= 0 {
			return errors.New("media_cache_setting.retention_hours must be a number greater than 0")
		}
	}
	return nil
}
