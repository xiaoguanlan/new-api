package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/abema/go-mp4"
	_ "golang.org/x/image/webp"
)

// ReferenceMedia is measured by the host, never accepted from client JSON.
// Path and FileRef are declarative plugin references into its outbound request.
type ReferenceMedia struct {
	Kind     string  `json:"kind"`
	URL      string  `json:"url,omitempty"`
	FileRef  string  `json:"fileRef,omitempty"`
	Path     []any   `json:"path,omitempty"`
	MaxBytes int64   `json:"maxBytes"`
	Duration float64 `json:"duration"`
	Size     int64   `json:"size"`
}

const referenceMediaTTL = 24 * time.Hour

var referenceMediaID = regexp.MustCompile(`^[A-Za-z0-9_-]{48}$`)
var referenceMediaCleanup sync.Mutex
var referenceMediaHTTPClient = NewReferenceMediaClient()

func referenceMediaDir() string {
	return common.GetEnvOrDefaultString("REFERENCE_MEDIA_DIR", "data/reference-media")
}

// NewReferenceMediaClient keeps arbitrary reference URLs public-only even if
// an operator permits private provider base URLs elsewhere in fetch settings.
func NewReferenceMediaClient() *http.Client {
	client := newProtectedFetchHTTPClientWithProxy(nil, nil, func() (*common.SSRFProtection, bool, error) {
		return &common.SSRFProtection{ApplyIPFilterForDomain: true}, true, nil
	}, nil)
	client.Timeout = 20 * time.Second
	client.CheckRedirect = func(request *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("too many reference media redirects")
		}
		if request.URL.User != nil || request.URL.Scheme != "https" && request.URL.Scheme != "http" {
			return fmt.Errorf("invalid reference media URL")
		}
		if len(via) > 0 && via[len(via)-1].URL.Scheme == "https" && request.URL.Scheme != "https" {
			return fmt.Errorf("reference media HTTPS downgrade rejected")
		}
		return nil
	}
	return client
}

func FetchReferenceMedia(ctx context.Context, rawURL string, maximum int64) ([]byte, string, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.Scheme != "https" && parsed.Scheme != "http" {
		return nil, "", fmt.Errorf("reference media requires a public HTTP or HTTPS URL")
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", fmt.Errorf("invalid reference media URL")
	}
	response, err := referenceMediaHTTPClient.Do(request)
	if err != nil {
		return nil, "", fmt.Errorf("could not download reference media")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("reference media download returned HTTP %d", response.StatusCode)
	}
	if response.ContentLength > maximum {
		return nil, "", fmt.Errorf("reference media exceeds file size limit")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maximum+1))
	if err != nil || int64(len(data)) > maximum {
		return nil, "", fmt.Errorf("reference media exceeds size limit or could not be read")
	}
	return data, response.Header.Get("Content-Type"), nil
}

// ProbeReferenceMedia accepts complete, bounded bytes. Unsupported/incomplete
// containers fail closed instead of trusting extensions, MIME, or client duration.
func ProbeReferenceMedia(data []byte, kind, contentType string) (float64, string, error) {
	if len(data) == 0 {
		return 0, "", fmt.Errorf("reference media is empty")
	}
	if kind == "image" {
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width <= 0 || config.Height <= 0 || int64(config.Width)*int64(config.Height) > 100_000_000 {
			return 0, "", fmt.Errorf("invalid or unsupported reference image")
		}
		return 0, "image/" + format, nil
	}
	if kind != "video" && kind != "audio" {
		return 0, "", fmt.Errorf("invalid reference media kind")
	}
	var duration float64
	mediaType, _, _ := mime.ParseMediaType(contentType)
	if len(data) >= 12 && string(data[4:8]) == "ftyp" {
		// Inspect handler and media headers, including HEVC/AV1 tracks which
		// older Probe codec enumerations do not classify as video.
		video, audio := false, false
		_, err := mp4.ReadBoxStructure(bytes.NewReader(data), func(handle *mp4.ReadHandle) (any, error) {
			switch handle.BoxInfo.Type.String() {
			case "moov", "trak", "mdia":
				return handle.Expand()
			case "hdlr":
				payload, _, err := handle.ReadPayload()
				if err != nil {
					return nil, err
				}
				handler := payload.(*mp4.Hdlr).HandlerType
				video = video || string(handler[:]) == "vide"
				audio = audio || string(handler[:]) == "soun"
			case "mdhd":
				payload, _, err := handle.ReadPayload()
				if err != nil {
					return nil, err
				}
				header := payload.(*mp4.Mdhd)
				if header.Timescale == 0 {
					return nil, fmt.Errorf("invalid media timescale")
				}
				duration = max(duration, float64(header.GetDuration())/float64(header.Timescale))
			case "moof":
				return nil, fmt.Errorf("fragmented reference media is not supported")
			}
			return nil, nil
		})
		if err != nil || kind == "video" && !video || kind == "audio" && (!audio || video) {
			return 0, "", fmt.Errorf("invalid or unsupported reference media tracks")
		}
		mediaType = kind + "/mp4"
	} else if kind == "audio" {
		extension := ""
		switch {
		case len(data) > 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WAVE":
			extension, mediaType = ".wav", "audio/wav"
		case len(data) > 4 && string(data[:4]) == "fLaC":
			extension, mediaType = ".flac", "audio/flac"
		case len(data) > 4 && string(data[:4]) == "OggS":
			extension, mediaType = ".ogg", "audio/ogg"
		case len(data) > 3 && string(data[:3]) == "ID3", len(data) > 2 && binary.BigEndian.Uint16(data[:2])&0xffe0 == 0xffe0:
			extension, mediaType = ".mp3", "audio/mpeg"
		default:
			return 0, "", fmt.Errorf("unsupported reference audio format")
		}
		var err error
		duration, err = common.GetAudioDuration(context.Background(), bytes.NewReader(data), extension)
		if err != nil {
			return 0, "", fmt.Errorf("could not read reference audio duration")
		}
	} else {
		return 0, "", fmt.Errorf("unsupported reference video format; use MP4")
	}
	if duration <= 0 || math.IsNaN(duration) || math.IsInf(duration, 0) || duration > 3600 {
		return 0, "", fmt.Errorf("invalid reference media duration")
	}
	return duration, mediaType, nil
}

// StoreReferenceMedia freezes URL bytes. The random capability expires after
// 24h. Multi-node deployments must mount REFERENCE_MEDIA_DIR as shared storage.
func StoreReferenceMedia(data []byte, contentType string) (string, error) {
	base, err := url.Parse(strings.TrimRight(system_setting.ServerAddress, "/"))
	if err != nil || base.Hostname() == "" || base.User != nil || base.Scheme != "https" && base.Scheme != "http" || base.RawQuery != "" || base.Fragment != "" {
		return "", fmt.Errorf("configure a public server address for reference media")
	}
	maximum := int64(max(constant.MaxFileDownloadMB, 1)) << 20
	if int64(len(data)) > maximum {
		return "", fmt.Errorf("reference media exceeds host size limit")
	}
	dir := referenceMediaDir()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", fmt.Errorf("could not store reference media")
	}
	if referenceMediaCleanup.TryLock() {
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) > referenceMediaTTL {
				_ = os.Remove(filepath.Join(dir, entry.Name()))
			}
		}
		referenceMediaCleanup.Unlock()
	}
	id, err := common.GenerateRandomCharsKey(48)
	if err != nil {
		return "", err
	}
	if !referenceMediaID.MatchString(id) {
		return "", fmt.Errorf("could not create reference media ID")
	}
	if err := os.WriteFile(filepath.Join(dir, id), data, 0600); err != nil {
		return "", fmt.Errorf("could not store reference media")
	}
	return base.String() + "/v1/reference-media/" + id, nil
}

// OpenReferenceMedia never interprets a user-supplied filesystem path.
func OpenReferenceMedia(id string) (*os.File, error) {
	if !referenceMediaID.MatchString(id) {
		return nil, os.ErrNotExist
	}
	file, err := os.Open(filepath.Join(referenceMediaDir(), id))
	if err != nil {
		return nil, os.ErrNotExist
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || time.Since(info.ModTime()) > referenceMediaTTL {
		file.Close()
		return nil, os.ErrNotExist
	}
	return file, nil
}
