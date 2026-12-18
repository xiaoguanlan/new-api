package common

import "sync"

// MediaCacheConfig is the runtime copy of media_cache_setting. It is kept in
// the common package so service code can read it without importing setting
// packages that may depend on service.
type MediaCacheConfig struct {
	Enabled                bool
	Dir                    string
	MaxSizeBytes           int64
	RetentionSeconds       int64
	CleanupIntervalSeconds int64
	HideUpstreamURL        bool
}

var (
	mediaCacheConfigMu sync.RWMutex
	mediaCacheConfig   = MediaCacheConfig{
		Enabled:                false,
		Dir:                    "",
		MaxSizeBytes:           10 * 1024 * 1024 * 1024,
		RetentionSeconds:       24 * 60 * 60,
		CleanupIntervalSeconds: 5 * 60,
		HideUpstreamURL:        true,
	}
)

func SetMediaCacheConfig(config MediaCacheConfig) {
	mediaCacheConfigMu.Lock()
	defer mediaCacheConfigMu.Unlock()
	mediaCacheConfig = config
}

func GetMediaCacheConfig() MediaCacheConfig {
	mediaCacheConfigMu.RLock()
	defer mediaCacheConfigMu.RUnlock()
	return mediaCacheConfig
}

// IsMediaCacheEnabled reports whether local media caching is currently enabled.
func IsMediaCacheEnabled() bool {
	mediaCacheConfigMu.RLock()
	defer mediaCacheConfigMu.RUnlock()
	return mediaCacheConfig.Enabled
}
