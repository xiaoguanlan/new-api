package jsplugin

import (
	"context"
	"fmt"
	"io"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// prepareReferenceMedia runs outside JS before building/reserving a task.
// It resolves only references returned by the plugin, never vendor field names.
func (a *TaskAdaptor) prepareReferenceMedia(c *gin.Context, info *relaycommon.RelayInfo) error {
	if a.referenceMedia != nil || !a.plugin.Engine.HasExport("referenceMedia") {
		return nil
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Second)
	defer cancel()
	value, err := a.plugin.Engine.Call(ctx, "referenceMedia", a.submitContext(c, info))
	if err != nil {
		return err
	}
	var references []service.ReferenceMedia
	if err := convert(value, &references); err != nil || len(references) > 128 {
		return fmt.Errorf("invalid reference media list")
	}
	measured := make([]service.ReferenceMedia, 0, len(references))
	maximum := int64(max(constant.MaxFileDownloadMB, 1)) << 20
	var total int64
	for _, reference := range references {
		if reference.MaxBytes <= 0 || reference.MaxBytes > maximum {
			reference.MaxBytes = maximum
		}
		if (reference.URL == "") == (reference.FileRef == "") {
			return fmt.Errorf("reference media requires one URL or uploaded file")
		}
		var data []byte
		contentType := ""
		if reference.URL != "" {
			data, contentType, err = service.FetchReferenceMedia(ctx, reference.URL, reference.MaxBytes)
		} else {
			form, parseErr := common.ParseMultipartFormReusable(c)
			if parseErr != nil {
				return fmt.Errorf("could not read uploaded reference media")
			}
			defer form.RemoveAll()
			field, index, valid := pluginruntime.ParseFileReference(reference.FileRef)
			if !valid || index >= len(form.File[field]) {
				return fmt.Errorf("invalid uploaded reference media")
			}
			header := form.File[field][index]
			if header.Size > reference.MaxBytes {
				return fmt.Errorf("reference media exceeds file size limit")
			}
			file, openErr := header.Open()
			if openErr != nil {
				return fmt.Errorf("could not read uploaded reference media")
			}
			data, err = io.ReadAll(io.LimitReader(file, reference.MaxBytes+1))
			file.Close()
			contentType = header.Header.Get("Content-Type")
		}
		if err != nil {
			return err
		}
		if int64(len(data)) > reference.MaxBytes {
			return fmt.Errorf("reference media exceeds file size limit")
		}
		total += int64(len(data))
		if total > maximum {
			return fmt.Errorf("reference media exceeds total download size limit")
		}
		duration, mediaType, probeErr := service.ProbeReferenceMedia(data, reference.Kind, contentType)
		if probeErr != nil {
			return probeErr
		}
		reference.Size = int64(len(data))
		reference.Duration = duration
		if reference.URL != "" {
			reference.URL, err = service.StoreReferenceMedia(data, mediaType)
			if err != nil {
				return err
			}
		}
		measured = append(measured, reference)
	}
	a.referenceMedia = measured
	return nil
}
