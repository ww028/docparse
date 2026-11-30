package docparse

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	textunicode "golang.org/x/text/encoding/unicode"
)

const (
	maxDocumentTextRunes  = 300000
	maxDocumentBlocks     = 2000
	maxDocumentBlockRunes = 8000
)

// Block is an ordered piece of extracted text and its source location.
type Block struct {
	Number    int    `json:"number"`
	Text      string `json:"text"`
	Heading   string `json:"heading,omitempty"`
	Location  string `json:"location"`
	StartLine int    `json:"startLine,omitempty"`
	EndLine   int    `json:"endLine,omitempty"`
}

func decodeDocumentText(data []byte) (string, error) {
	var text []byte
	var err error
	switch {
	case bytes.HasPrefix(data, []byte{0xff, 0xfe}):
		text, err = textunicode.UTF16(textunicode.LittleEndian, textunicode.ExpectBOM).NewDecoder().Bytes(data)
		if err == nil {
			back, encodeErr := textunicode.UTF16(textunicode.LittleEndian, textunicode.UseBOM).NewEncoder().Bytes(text)
			if encodeErr != nil || !bytes.Equal(back, data) {
				err = errors.New("invalid UTF-16")
			}
		}
	case bytes.HasPrefix(data, []byte{0xfe, 0xff}):
		text, err = textunicode.UTF16(textunicode.BigEndian, textunicode.ExpectBOM).NewDecoder().Bytes(data)
		if err == nil {
			back, encodeErr := textunicode.UTF16(textunicode.BigEndian, textunicode.UseBOM).NewEncoder().Bytes(text)
			if encodeErr != nil || !bytes.Equal(back, data) {
				err = errors.New("invalid UTF-16")
			}
		}
	default:
		data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
		if utf8.Valid(data) {
			text = data
		} else {
			text, err = simplifiedchinese.GB18030.NewDecoder().Bytes(data)
			if err == nil {
				back, encodeErr := simplifiedchinese.GB18030.NewEncoder().Bytes(text)
				if encodeErr != nil || !bytes.Equal(back, data) {
					err = errors.New("invalid encoding")
				}
			}
		}
	}
	if err != nil || len(text) > 4<<20 || !utf8.Valid(text) {
		return "", errors.New("文档编码无法识别或解码内容过大，请使用 UTF-8、带 BOM 的 UTF-16 或 GB18030/GBK。")
	}
	value := strings.ReplaceAll(strings.ReplaceAll(string(text), "\r\n", "\n"), "\r", "\n")
	for _, r := range value {
		if unicode.IsControl(r) && r != '\n' && r != '\t' && r != '\f' {
			return "", errors.New("文档包含二进制或不支持的控制字符。")
		}
	}
	if strings.TrimSpace(value) == "" {
		return "", errors.New("文档没有可读取的文字。")
	}
	if utf8.RuneCountInString(value) > maxDocumentTextRunes {
		return "", errors.New("文档文字超过 300000 字，请拆分文件。")
	}
	return value, nil
}

type documentBlockBuilder struct {
	blocks []Block
	runes  int
}

func (b *documentBlockBuilder) add(text, heading, location string, startLine, endLine int) error {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	runes := []rune(text)
	b.runes += len(runes)
	if b.runes > maxDocumentTextRunes {
		return errors.New("文档文字超过 300000 字，请拆分文件。")
	}
	for offset := 0; offset < len(runes); offset += maxDocumentBlockRunes {
		if len(b.blocks) >= maxDocumentBlocks {
			return errors.New("文档结构超过 2000 个区块，请拆分文件。")
		}
		b.blocks = append(b.blocks, Block{Number: len(b.blocks) + 1,
			Text:    string(runes[offset:min(offset+maxDocumentBlockRunes, len(runes))]),
			Heading: heading, Location: location, StartLine: startLine, EndLine: endLine})
	}
	return nil
}

func parseTextDocument(data []byte, format Format) ([]Block, error) {
	text, err := decodeDocumentText(data)
	if err != nil {
		return nil, err
	}
	var builder documentBlockBuilder
	var lines []string
	heading, fence := "", ""
	start, size := 1, 0
	flush := func(end int) error {
		err := builder.add(strings.Join(lines, "\n"), heading, fmt.Sprintf("第 %d–%d 行", start, end), start, end)
		lines, size = nil, 0
		return err
	}
	for i, line := range strings.Split(text, "\n") {
		number := i + 1
		trimmed := strings.TrimSpace(line)
		isHeading := false
		if format == Markdown {
			if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
				marker := trimmed[:3]
				if fence == "" {
					fence = marker
				} else if fence == marker {
					fence = ""
				}
			} else if fence == "" {
				level := len(trimmed) - len(strings.TrimLeft(trimmed, "#"))
				isHeading = level > 0 && level <= 6 && len(trimmed) > level && trimmed[level] == ' '
			}
		}
		length := utf8.RuneCountInString(line) + 1
		if len(lines) > 0 && (isHeading || size+length > maxDocumentBlockRunes) {
			if err := flush(number - 1); err != nil {
				return nil, err
			}
		}
		if isHeading {
			heading = strings.TrimSpace(strings.Trim(trimmed, "# "))
			if value := []rune(heading); len(value) > 200 {
				heading = string(value[:200])
			}
		}
		if len(lines) == 0 {
			start = number
		}
		lines = append(lines, line)
		size += length
	}
	if err := flush(strings.Count(text, "\n") + 1); err != nil {
		return nil, err
	}
	return builder.blocks, nil
}
