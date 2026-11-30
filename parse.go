// Package docparse extracts ordered text blocks from in-memory documents.
package docparse

import (
	"errors"
	"mime"
)

// Format is an explicit input format supported by Parse.
type Format string

const (
	TXT      Format = "txt"
	Markdown Format = "markdown"
	DOCX     Format = "docx"
	XLSX     Format = "xlsx"

	// MaxInputBytes is the maximum size accepted by Detect and Parse.
	MaxInputBytes = 20 << 20
)

var (
	// ErrUnsupportedFormat indicates an unsupported MIME type or Format.
	ErrUnsupportedFormat = errors.New("不支持的文档格式。")
	errInputTooLarge     = errors.New("文档超过 20 MiB 或无法读取。")
	errEmptyText         = errors.New("文档没有可读取的文字。")
)

// Detect selects a format from the MIME type and validates its encoding or
// container. It does not extract all content; callers must still handle Parse errors.
func Detect(data []byte, contentType string) (Format, error) {
	if len(data) > MaxInputBytes {
		return "", errInputTooLarge
	}
	mediaType, _, _ := mime.ParseMediaType(contentType)
	var format Format
	var err error
	switch mediaType {
	case "text/plain":
		format = TXT
		_, err = decodeDocumentText(data)
	case "text/markdown", "text/x-markdown":
		format = Markdown
		_, err = decodeDocumentText(data)
	case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
		format = DOCX
		_, err = openDOCX(data)
	case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
		format = XLSX
		_, err = openOfficePackage(data, "xl/workbook.xml", xlsxMainType, "XLSX")
	default:
		return "", ErrUnsupportedFormat
	}
	if err != nil {
		return "", err
	}
	return format, nil
}

// Parse extracts blocks in reading order with one-based indices. It returns
// no partial result if the format is invalid, empty or exceeds a limit.
func Parse(data []byte, format Format) ([]Block, error) {
	if len(data) > MaxInputBytes {
		return nil, errInputTooLarge
	}
	var blocks []Block
	var err error
	switch format {
	case TXT, Markdown:
		blocks, err = parseTextDocument(data, format)
	case DOCX:
		blocks, err = parseDOCX(data)
	case XLSX:
		blocks, err = parseXLSX(data)
	default:
		return nil, ErrUnsupportedFormat
	}
	if err != nil {
		return nil, err
	}
	if len(blocks) == 0 {
		return nil, errEmptyText
	}
	return blocks, nil
}
