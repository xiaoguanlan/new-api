package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	MediaCacheAccessQueryParameter = "access"
	mediaCacheAccessVersion        = "v1"
	mediaCacheAccessLength         = 43

	mediaCacheItemRoutePrefix = "/api/media/"
)

var (
	ErrMediaCacheDisabled     = errors.New("media cache is disabled")
	mediaCacheKeyPattern      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$`)
	mediaCacheFileHashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
	mediaCacheMu              sync.Mutex
	mediaCacheCleanupOnce     sync.Once
)

// MediaCacheItemInfo is the public description attached to logs and responses.
type MediaCacheItemInfo struct {
	Id        int    `json:"id"`
	MediaType string `json:"type"`
	MimeType  string `json:"mime_type,omitempty"`
	Url       string `json:"url"`
}

func mediaCacheRoot() string {
	config := common.GetMediaCacheConfig()
	dir := strings.TrimSpace(config.Dir)
	if dir == "" {
		dir = filepath.Join("data", "media-cache")
	}
	return dir
}

func mediaCacheSafeSegment(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "unknown"
	}
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	out := b.String()
	if len(out) > 128 {
		out = out[:128]
	}
	return out
}

func mediaCacheExtension(mimeType string) string {
	mimeType = strings.ToLower(strings.TrimSpace(strings.Split(mimeType, ";")[0]))
	switch mimeType {
	case "video/mp4":
		return ".mp4"
	case "video/webm":
		return ".webm"
	case "video/quicktime":
		return ".mov"
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "audio/mpeg":
		return ".mp3"
	case "audio/wav", "audio/x-wav":
		return ".wav"
	case "audio/ogg":
		return ".ogg"
	case "audio/mp4":
		return ".m4a"
	}
	if exts, _ := mime.ExtensionsByType(mimeType); len(exts) > 0 {
		return exts[0]
	}
	return ".bin"
}

func mediaTypeFromMime(mimeType string) string {
	lower := strings.ToLower(strings.TrimSpace(mimeType))
	switch {
	case strings.HasPrefix(lower, "video/"):
		return "video"
	case strings.HasPrefix(lower, "audio/"):
		return "audio"
	case strings.HasPrefix(lower, "image/"):
		return "image"
	default:
		return "file"
	}
}

func detectMediaType(typeHint, mimeType string) string {
	switch strings.ToLower(strings.TrimSpace(typeHint)) {
	case "video", "audio", "image", "file":
		return strings.ToLower(strings.TrimSpace(typeHint))
	}
	if mediaTypeFromMime(mimeType) != "file" {
		return mediaTypeFromMime(mimeType)
	}
	return "file"
}

func detectMimeFromFilename(path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	if ext == "" {
		return ""
	}
	if mt := mime.TypeByExtension(ext); mt != "" {
		return mt
	}
	return ""
}

func mediaCacheRelativePath(taskID, artifactKey, mimeType string) string {
	ext := mediaCacheExtension(mimeType)
	key := mediaCacheSafeSegment(artifactKey)
	return filepath.Join("tasks", mediaCacheSafeSegment(taskID), key+ext)
}

func resolveMediaCacheAbsolutePath(relative string) (string, error) {
	clean := filepath.Clean(relative)
	if clean == "." || clean == ".." || filepath.IsAbs(clean) || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("invalid media cache path")
	}
	root, err := filepath.Abs(mediaCacheRoot())
	if err != nil {
		return "", err
	}
	abs := filepath.Join(root, clean)
	rel, err := filepath.Rel(root, abs)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errors.New("media cache path escapes root")
	}
	return abs, nil
}

// IssueMediaCacheAccess creates a stable capability bound to the item id.
func IssueMediaCacheAccess(itemId int) (string, error) {
	if itemId <= 0 || common.CryptoSecret == "" {
		return "", ErrTaskArtifactAccessInvalid
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write([]byte(mediaCacheAccessVersion + "\x00media\x00" + strconv.Itoa(itemId)))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func VerifyMediaCacheAccess(access string, itemId int) bool {
	if itemId <= 0 || len(access) != mediaCacheAccessLength || common.CryptoSecret == "" {
		return false
	}
	sig, err := base64.RawURLEncoding.Strict().DecodeString(access)
	if err != nil || len(sig) != sha256.Size {
		return false
	}
	mac := hmac.New(sha256.New, []byte(common.CryptoSecret))
	_, _ = mac.Write([]byte(mediaCacheAccessVersion + "\x00media\x00" + strconv.Itoa(itemId)))
	return hmac.Equal(sig, mac.Sum(nil))
}

// BuildMediaCacheContentURL returns a capability URL for a cached media item,
// addressed by its content hash (falling back to the numeric id for legacy
// rows whose file is not available locally).
func BuildMediaCacheContentURL(item *model.MediaCacheItem) (string, error) {
	if item == nil || item.Id <= 0 {
		return "", ErrTaskArtifactAccessInvalid
	}
	ref := MediaCacheItemRef(item)
	if ref == "" {
		return "", ErrTaskArtifactAccessInvalid
	}
	baseAddress := strings.TrimSpace(system_setting.TaskPublicAddress)
	if baseAddress == "" {
		baseAddress = strings.TrimSpace(system_setting.ServerAddress)
	}
	baseURL, err := url.Parse(baseAddress)
	if err != nil || baseURL.Host == "" {
		return "", ErrTaskArtifactAccessInvalid
	}
	access, err := IssueMediaCacheAccess(item.Id)
	if err != nil {
		return "", err
	}
	baseURL.Path = strings.TrimRight(baseURL.Path, "/") + mediaCacheItemRoutePrefix + url.PathEscape(ref)
	query := baseURL.Query()
	query.Set(MediaCacheAccessQueryParameter, access)
	baseURL.RawQuery = query.Encode()
	return baseURL.String(), nil
}

// IsMediaCacheFileHash reports whether value is a lowercase SHA-256 hex digest.
func IsMediaCacheFileHash(value string) bool {
	return mediaCacheFileHashPattern.MatchString(strings.TrimSpace(value))
}

func normalizeMediaCacheFileHash(value string) string {
	hash := strings.ToLower(strings.TrimSpace(value))
	if !mediaCacheFileHashPattern.MatchString(hash) {
		return ""
	}
	return hash
}

// MediaCacheItemRef is the public path identifier for a cached item: the
// lowercase SHA-256 hex digest of its content. Legacy rows without a stored
// hash are backfilled from the local file when available, and fall back to the
// numeric item id otherwise.
func MediaCacheItemRef(item *model.MediaCacheItem) string {
	if item == nil || item.Id <= 0 {
		return ""
	}
	if hash := normalizeMediaCacheFileHash(item.FileHash); hash != "" {
		return hash
	}
	if hash := backfillMediaCacheFileHash(item); hash != "" {
		return hash
	}
	return strconv.Itoa(item.Id)
}

func backfillMediaCacheFileHash(item *model.MediaCacheItem) string {
	abs, err := resolveMediaCacheAbsolutePath(item.FilePath)
	if err != nil {
		return ""
	}
	file, err := os.Open(abs)
	if err != nil {
		return ""
	}
	defer file.Close()
	hash, err := hashMediaCacheContent(file)
	if err != nil {
		return ""
	}
	if err := model.UpdateMediaCacheItemFileHash(item.Id, hash); err != nil {
		return ""
	}
	item.FileHash = hash
	return hash
}

func hashMediaCacheContent(reader io.Reader) (string, error) {
	hasher := sha256.New()
	if _, err := io.Copy(hasher, reader); err != nil {
		return "", err
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

// MediaCacheItemURL builds the access URL for logs; empty when it cannot be built.
func MediaCacheItemURL(item *model.MediaCacheItem) string {
	if item == nil || item.Id <= 0 {
		return ""
	}
	u, err := BuildMediaCacheContentURL(item)
	if err != nil {
		return ""
	}
	return u
}

// AttachMediaCacheToLogs adds the locally cached task media to each log's
// other metadata so record details can preview it. Task consume logs are
// written at submission time, before the media exists, so the link is resolved
// from the durable media_cache_items rows whenever logs are read.
func AttachMediaCacheToLogs(logs []*model.Log) {
	if len(logs) == 0 {
		return
	}
	taskIDs := make([]string, 0, len(logs))
	seen := make(map[string]struct{}, len(logs))
	for _, log := range logs {
		if log == nil {
			continue
		}
		taskID := TaskIDFromLogOther(log.Other)
		if taskID == "" {
			continue
		}
		if _, exists := seen[taskID]; exists {
			continue
		}
		seen[taskID] = struct{}{}
		taskIDs = append(taskIDs, taskID)
	}
	if len(taskIDs) == 0 {
		return
	}
	items, err := model.ListMediaCacheItemsByTasks(taskIDs)
	if err != nil || len(items) == 0 {
		return
	}
	byTask := make(map[string][]MediaCacheItemInfo, len(taskIDs))
	for _, item := range items {
		if item == nil {
			continue
		}
		url := mediaCacheLogURL(item)
		if url == "" {
			continue
		}
		byTask[item.TaskId] = append(byTask[item.TaskId], MediaCacheItemInfo{
			Id:        item.Id,
			MediaType: item.MediaType,
			MimeType:  item.MimeType,
			Url:       url,
		})
	}
	for _, log := range logs {
		if log == nil {
			continue
		}
		taskID := TaskIDFromLogOther(log.Other)
		if taskID == "" {
			continue
		}
		if infos := byTask[taskID]; len(infos) > 0 {
			log.Other = setLogOtherMediaItems(log.Other, infos)
		}
	}
}

func setLogOtherMediaItems(other string, items []MediaCacheItemInfo) string {
	var values map[string]json.RawMessage
	if err := common.UnmarshalJsonStr(other, &values); err != nil {
		return other
	}
	if values == nil {
		values = make(map[string]json.RawMessage)
	}
	encodedItems, err := common.Marshal(items)
	if err != nil {
		return other
	}
	urls := make([]string, 0, len(items))
	for _, item := range items {
		urls = append(urls, item.Url)
	}
	encodedURLs, err := common.Marshal(urls)
	if err != nil {
		return other
	}
	values["media_items"] = encodedItems
	values["media_urls"] = encodedURLs
	encoded, err := common.Marshal(values)
	if err != nil {
		return other
	}
	return string(encoded)
}

// mediaCacheLogURL prefers an absolute capability URL and falls back to a
// same-origin path when no public base address is configured, since log
// previews are rendered in the web console of the same gateway. A default
// loopback address is not usable from a browser on another host.
func mediaCacheLogURL(item *model.MediaCacheItem) string {
	if item == nil || item.Id <= 0 {
		return ""
	}
	if mediaCacheHasPublicBaseAddress() {
		if url := MediaCacheItemURL(item); url != "" {
			return url
		}
	}
	access, err := IssueMediaCacheAccess(item.Id)
	if err != nil {
		return ""
	}
	ref := MediaCacheItemRef(item)
	if ref == "" {
		return ""
	}
	return fmt.Sprintf("%s%s?%s=%s", mediaCacheItemRoutePrefix, url.PathEscape(ref), MediaCacheAccessQueryParameter, url.QueryEscape(access))
}

func mediaCacheHasPublicBaseAddress() bool {
	base := strings.TrimSpace(system_setting.TaskPublicAddress)
	if base == "" {
		base = strings.TrimSpace(system_setting.ServerAddress)
	}
	if base == "" {
		return false
	}
	parsed, err := url.Parse(base)
	if err != nil || parsed.Host == "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host != "localhost" && host != "127.0.0.1" && host != "::1"
}

// TaskIDFromLogOther reads the task id a task consume or refund log records
// under other.task_id.
func TaskIDFromLogOther(other string) string {
	if strings.TrimSpace(other) == "" {
		return ""
	}
	return strings.TrimSpace(gjson.Get(other, "task_id").String())
}

func mediaCacheItemInfo(item *model.MediaCacheItem) MediaCacheItemInfo {
	return MediaCacheItemInfo{
		Id:        item.Id,
		MediaType: item.MediaType,
		MimeType:  item.MimeType,
		Url:       MediaCacheItemURL(item),
	}
}

// SaveMediaCacheItemStream persists content streamed from reader and records a
// DB row. Oversized content is rejected. It evicts old items to stay within
// the configured cap. Returns nil,nil when caching is disabled.
func SaveMediaCacheItemStream(ctx context.Context, userId int, taskID, artifactKey, logIdStr, source, mediaType, mimeType string, reader io.Reader) (*model.MediaCacheItem, error) {
	config := common.GetMediaCacheConfig()
	if !config.Enabled {
		return nil, nil
	}
	if reader == nil {
		return nil, errors.New("media cache content is nil")
	}
	maxSize := config.MaxSizeBytes
	if maxSize <= 0 {
		maxSize = 10 * 1024 * 1024 * 1024
	}
	if taskID == "" {
		taskID = fmt.Sprintf("media-%d", time.Now().UnixNano())
	}
	if artifactKey == "" {
		artifactKey = "media"
	}
	if !mediaCacheKeyPattern.MatchString(artifactKey) {
		artifactKey = mediaCacheSafeSegment(artifactKey)
	}
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	mediaType = detectMediaType(mediaType, mimeType)

	relative := mediaCacheRelativePath(taskID, artifactKey, mimeType)
	absPath, err := resolveMediaCacheAbsolutePath(relative)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(absPath), 0o755); err != nil {
		return nil, err
	}

	mediaCacheMu.Lock()
	tmp, err := os.CreateTemp(filepath.Dir(absPath), ".media-*.tmp")
	if err != nil {
		mediaCacheMu.Unlock()
		return nil, err
	}
	tmpPath := tmp.Name()
	hasher := sha256.New()
	written, copyErr := io.Copy(tmp, io.TeeReader(io.LimitReader(reader, maxSize+1), hasher))
	closeErr := tmp.Close()
	if copyErr != nil || closeErr != nil || written <= 0 || written > maxSize {
		_ = os.Remove(tmpPath)
		mediaCacheMu.Unlock()
		if copyErr != nil {
			return nil, copyErr
		}
		if closeErr != nil {
			return nil, closeErr
		}
		if written <= 0 {
			return nil, errors.New("media cache content is empty")
		}
		return nil, fmt.Errorf("media cache content exceeds limit: %d bytes", maxSize)
	}
	evictMediaCacheToFitLocked(int64(written))
	if err := os.Rename(tmpPath, absPath); err != nil {
		_ = os.Remove(tmpPath)
		mediaCacheMu.Unlock()
		return nil, err
	}
	mediaCacheMu.Unlock()

	item := &model.MediaCacheItem{
		UserId:      userId,
		TaskId:      taskID,
		ArtifactKey: artifactKey,
		LogId:       parseLogId(logIdStr),
		Source:      source,
		MediaType:   mediaType,
		MimeType:    mimeType,
		FileHash:    hex.EncodeToString(hasher.Sum(nil)),
		FilePath:    relative,
		SizeBytes:   written,
		NodeName:    common.NodeName,
		CreatedAt:   common.GetTimestamp(),
	}
	if existing, err := model.GetMediaCacheItemByTask(taskID, artifactKey); err == nil && existing != nil {
		item.Id = existing.Id
		item.CreatedAt = existing.CreatedAt
		if err := model.UpdateMediaCacheItem(item); err != nil {
			_ = os.Remove(absPath)
			return nil, err
		}
		return item, nil
	}
	if err := model.CreateMediaCacheItem(item); err != nil {
		_ = os.Remove(absPath)
		return nil, err
	}
	return item, nil
}

func parseLogId(s string) int {
	if s == "" {
		return 0
	}
	id, _ := strconv.Atoi(s)
	return id
}

// SaveMediaCacheBytes persists in-memory bytes.
func SaveMediaCacheBytes(userId int, taskID, artifactKey, logIdStr, source, mediaType, mimeType string, data []byte) (*model.MediaCacheItem, error) {
	if len(data) == 0 {
		return nil, nil
	}
	return SaveMediaCacheItemStream(context.Background(), userId, taskID, artifactKey, logIdStr, source, mediaType, mimeType, strings.NewReader(string(data)))
}

// SaveMediaCacheFromURL downloads a URL and caches it. Security/SSRF handling is
// the caller's responsibility; this only streams the response.
func SaveMediaCacheFromURL(ctx context.Context, client *http.Client, userId int, taskID, artifactKey, source, mediaType, rawURL string) (*model.MediaCacheItem, error) {
	if !common.IsMediaCacheEnabled() || strings.TrimSpace(rawURL) == "" {
		return nil, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return nil, fmt.Errorf("media download returned status %d", resp.StatusCode)
	}
	mimeType := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = detectMimeFromFilename(rawURL)
	}
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	mediaType = detectMediaType(mediaType, mimeType)
	return SaveMediaCacheItemStream(ctx, userId, taskID, artifactKey, "", source, mediaType, mimeType, resp.Body)
}

// ResolveMediaCacheForTask finds a local cached file for a task artifact.
func ResolveMediaCacheForTask(taskID, artifactKey string) (*model.MediaCacheItem, string, bool) {
	item, err := model.GetMediaCacheItemByTask(taskID, artifactKey)
	if err != nil || item == nil {
		return nil, "", false
	}
	abs, err := resolveMediaCacheAbsolutePath(item.FilePath)
	if err != nil {
		return item, "", false
	}
	if _, err := os.Stat(abs); err != nil {
		return item, "", false
	}
	return item, abs, true
}

// MediaContentSecurityPolicy returns a CSP compatible with direct browser
// playback. Browsers wrap direct video/audio responses in a media document, so
// "sandbox; default-src 'none'" blocks the media element itself and leaves a
// player that cannot start. Allow same-origin media for those responses while
// keeping the stricter sandbox for images and other files.
func MediaContentSecurityPolicy(contentType string) string {
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	if strings.HasPrefix(mimeType, "video/") || strings.HasPrefix(mimeType, "audio/") {
		return "default-src 'self'; media-src 'self'"
	}
	return "sandbox; default-src 'none'"
}

// ServeMediaCacheItem writes a cached file with range and cache headers.
func ServeMediaCacheItem(c *gin.Context, item *model.MediaCacheItem) error {
	if item == nil {
		return errors.New("media cache item is nil")
	}
	abs, err := resolveMediaCacheAbsolutePath(item.FilePath)
	if err != nil {
		return err
	}
	file, err := os.Open(abs)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	header := c.Writer.Header()
	if item.MimeType != "" {
		header.Set("Content-Type", item.MimeType)
	}
	header.Set("Cache-Control", "private, max-age=300")
	header.Set("Content-Security-Policy", MediaContentSecurityPolicy(item.MimeType))
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(c.Writer, c.Request, filepath.Base(abs), info.ModTime(), file)
	return nil
}

func servedByLocalNode(item *model.MediaCacheItem) bool {
	if item == nil || item.NodeName == "" || common.NodeName == "" {
		return true
	}
	return item.NodeName == common.NodeName
}

// MediaCacheItemAccessible reports whether the item's file exists on this node.
func MediaCacheItemAccessible(item *model.MediaCacheItem) bool {
	if item == nil {
		return false
	}
	abs, err := resolveMediaCacheAbsolutePath(item.FilePath)
	if err != nil {
		return false
	}
	_, err = os.Stat(abs)
	return err == nil
}

// NodeAddressForMediaCache resolves the node address registered in system
// instance info for forwarding media-cache requests across instances.
func NodeAddressForMediaCache(nodeName string) string {
	if nodeName == "" {
		return ""
	}
	instances, err := model.ListSystemInstances()
	if err != nil {
		return ""
	}
	for _, instance := range instances {
		if instance.NodeName != nodeName {
			continue
		}
		var info struct {
			Host  struct{ Address string } `json:"host"`
			Extra map[string]any           `json:"extra"`
			Node  map[string]any           `json:"node"`
		}
		if err := common.UnmarshalJsonStr(instance.Info, &info); err != nil {
			return ""
		}
		if addr := strings.TrimSpace(info.Host.Address); addr != "" {
			return strings.TrimRight(addr, "/")
		}
		if info.Extra != nil {
			if addr, ok := info.Extra["address"].(string); ok && strings.TrimSpace(addr) != "" {
				return strings.TrimRight(strings.TrimSpace(addr), "/")
			}
		}
	}
	return ""
}

// ProxyMediaCacheRequest forwards a media-cache GET/HEAD to the node that
// owns the local file. It returns true when the response was handled.
func ProxyMediaCacheRequest(c *gin.Context, item *model.MediaCacheItem) bool {
	if c == nil || item == nil || item.NodeName == "" || servedByLocalNode(item) {
		return false
	}
	address := NodeAddressForMediaCache(item.NodeName)
	if address == "" {
		return false
	}
	access, err := IssueMediaCacheAccess(item.Id)
	if err != nil {
		return false
	}
	ref := MediaCacheItemRef(item)
	if ref == "" {
		return false
	}
	target := fmt.Sprintf("%s/api/media/internal/%s?access=%s", address, url.PathEscape(ref), url.QueryEscape(access))
	req, err := http.NewRequestWithContext(c.Request.Context(), c.Request.Method, target, nil)
	if err != nil {
		return false
	}
	for _, name := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since"} {
		if v := c.GetHeader(name); v != "" {
			req.Header.Set(name, v)
		}
	}
	resp, err := GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		logger.LogWarn(c, common.LogText("media cache node forward failed node=%s error=%s", item.NodeName, err.Error()))
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return false
	}
	for _, name := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Content-Disposition", "Cache-Control"} {
		for _, v := range resp.Header.Values(name) {
			c.Writer.Header().Add(name, v)
		}
	}
	cspContentType := item.MimeType
	if strings.TrimSpace(cspContentType) == "" {
		cspContentType = c.Writer.Header().Get("Content-Type")
	}
	c.Writer.Header().Set("Content-Security-Policy", MediaContentSecurityPolicy(cspContentType))
	c.Writer.Header().Set("Referrer-Policy", "no-referrer")
	c.Writer.Header().Set("X-Content-Type-Options", "nosniff")
	c.Writer.WriteHeader(resp.StatusCode)
	if c.Request.Method == http.MethodHead {
		return true
	}
	_, _ = io.Copy(c.Writer, resp.Body)
	return true
}

// evictMediaCacheToFitLocked drops oldest items until adding incoming bytes
// fits under the configured cap. Caller must hold mediaCacheMu.
func evictMediaCacheToFitLocked(incoming int64) {
	config := common.GetMediaCacheConfig()
	maxBytes := config.MaxSizeBytes
	if maxBytes <= 0 {
		return
	}
	total, err := model.SumMediaCacheSize()
	if err != nil {
		return
	}
	for total+incoming > maxBytes {
		items, err := model.ListMediaCacheItemsOldest(50)
		if err != nil || len(items) == 0 {
			return
		}
		removedAny := false
		for _, item := range items {
			if item == nil {
				continue
			}
			if abs, err := resolveMediaCacheAbsolutePath(item.FilePath); err == nil {
				_ = os.Remove(abs)
			}
			if err := model.DB.Delete(&model.MediaCacheItem{}, item.Id).Error; err != nil {
				continue
			}
			total -= item.SizeBytes
			removedAny = true
			if total+incoming <= maxBytes {
				break
			}
		}
		if !removedAny {
			return
		}
	}
}

// CleanupMediaCache removes expired files and enforces the size cap.
func CleanupMediaCache() (deleted int, freed int64) {
	config := common.GetMediaCacheConfig()
	if !config.Enabled {
		return 0, 0
	}
	mediaCacheMu.Lock()
	defer mediaCacheMu.Unlock()

	now := common.GetTimestamp()
	retention := config.RetentionSeconds
	if retention > 0 {
		cutoff := now - retention
		for {
			items, err := model.ListMediaCacheItemsBefore(cutoff, 500)
			if err != nil || len(items) == 0 {
				break
			}
			for _, item := range items {
				if abs, err := resolveMediaCacheAbsolutePath(item.FilePath); err == nil {
					_ = os.Remove(abs)
				}
				if err := model.DB.Delete(&model.MediaCacheItem{}, item.Id).Error; err == nil {
					deleted++
					freed += item.SizeBytes
				}
			}
			if len(items) < 500 {
				break
			}
		}
	}
	// Enforce size cap.
	maxBytes := config.MaxSizeBytes
	if maxBytes > 0 {
		total, err := model.SumMediaCacheSize()
		if err == nil && total > maxBytes {
			for total > maxBytes {
				items, err := model.ListMediaCacheItemsOldest(200)
				if err != nil || len(items) == 0 {
					break
				}
				removed := false
				for _, item := range items {
					if abs, err := resolveMediaCacheAbsolutePath(item.FilePath); err == nil {
						_ = os.Remove(abs)
					}
					if err := model.DB.Delete(&model.MediaCacheItem{}, item.Id).Error; err == nil {
						total -= item.SizeBytes
						deleted++
						freed += item.SizeBytes
						removed = true
						if total <= maxBytes {
							break
						}
					}
				}
				if !removed {
					break
				}
			}
		}
	}
	cleanupOrphanMediaCacheFilesLocked()
	return deleted, freed
}

func cleanupOrphanMediaCacheFilesLocked() {
	// The configured cache dir may be relative (for example "data/media-cache").
	// Walk an absolute root so on-disk paths match the absolute paths derived
	// from the database rows; otherwise every cached file looks like an orphan.
	root, err := filepath.Abs(mediaCacheRoot())
	if err != nil {
		return
	}
	items, err := model.ListMediaCacheItemsOldest(100000)
	if err != nil {
		// Never treat the cache as empty when the database lookup fails.
		return
	}
	known := make(map[string]struct{}, len(items))
	for _, item := range items {
		if abs, err := resolveMediaCacheAbsolutePath(item.FilePath); err == nil {
			known[filepath.Clean(abs)] = struct{}{}
		}
	}
	_ = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		cleaned := filepath.Clean(path)
		if strings.HasSuffix(cleaned, ".tmp") && time.Since(info.ModTime()) > time.Hour {
			_ = os.Remove(cleaned)
			return nil
		}
		if _, ok := known[cleaned]; !ok {
			_ = os.Remove(cleaned)
		}
		return nil
	})
}

// StartMediaCacheCleanup starts the periodic disk monitor/cleanup task.
func StartMediaCacheCleanup() {
	mediaCacheCleanupOnce.Do(func() {
		go func() {
			ticker := time.NewTicker(5 * time.Minute)
			defer ticker.Stop()
			CleanupMediaCache()
			for range ticker.C {
				deleted, freed := CleanupMediaCache()
				if deleted > 0 {
					logger.LogInfo(context.Background(), common.LogText("media cache cleanup removed %d files, freed %d bytes", deleted, freed))
				}
			}
		}()
	})
}

// MediaCacheStats summarises the local cache state for the settings page.
type MediaCacheStats struct {
	Enabled       bool   `json:"enabled"`
	Dir           string `json:"dir"`
	ItemCount     int64  `json:"item_count"`
	TotalBytes    int64  `json:"total_bytes"`
	MaxSizeBytes  int64  `json:"max_size_bytes"`
	RetentionSecs int64  `json:"retention_seconds"`
}

func GetMediaCacheStats() MediaCacheStats {
	config := common.GetMediaCacheConfig()
	count, _ := model.CountMediaCacheItems()
	total, _ := model.SumMediaCacheSize()
	return MediaCacheStats{
		Enabled:       config.Enabled,
		Dir:           config.Dir,
		ItemCount:     count,
		TotalBytes:    total,
		MaxSizeBytes:  config.MaxSizeBytes,
		RetentionSecs: config.RetentionSeconds,
	}
}

// MediaCacheMimeFromData sniffs mime type from data bytes and path.
func MediaCacheMimeFromData(data []byte, path string) string {
	if mt := detectMimeFromFilename(path); mt != "" {
		return mt
	}
	if len(data) > 0 {
		if mt := http.DetectContentType(data); mt != "" {
			return mt
		}
	}
	return "application/octet-stream"
}

// IsMediaCachingEnabled reports whether local media caching is enabled.
func IsMediaCachingEnabled() bool {
	return common.IsMediaCacheEnabled()
}

// CacheTaskArtifactBytes stores captured artifact bytes for a completed task,
// guessing mime/type from headers, task metadata and content sniffing.
func CacheTaskArtifactBytes(task *model.Task, artifactKey string, data []byte, contentType string) {
	if task == nil || len(data) == 0 || !common.IsMediaCacheEnabled() {
		return
	}
	if artifactKey == "" || artifactKey == "media" {
		artifactKey = "video"
	}
	mimeType := strings.TrimSpace(strings.Split(contentType, ";")[0])
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = MediaCacheMimeFromData(data, artifactKey)
	}
	mediaType := detectMediaType("", mimeType)
	if _, err := SaveMediaCacheBytes(task.UserId, task.TaskID, artifactKey, "", model.MediaCacheSourceTaskArtifact, mediaType, mimeType, data); err != nil {
		logger.LogWarn(context.Background(), common.LogText("cache task artifact failed task=%s key=%s error=%s", task.TaskID, artifactKey, err.Error()))
	}
}

// DecodeTaskDataURL decodes a data: URL into its bytes and media type.
func DecodeTaskDataURL(dataURL string) ([]byte, string, error) {
	parts := strings.SplitN(dataURL, ",", 2)
	if len(parts) != 2 {
		return nil, "", errors.New("invalid data url")
	}
	header := strings.TrimPrefix(parts[0], "data:")
	mimeType := strings.TrimSuffix(strings.Split(header, ";")[0], ";base64")
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(parts[1]))
	if err != nil {
		return nil, "", err
	}
	return data, mimeType, nil
}
