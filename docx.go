package docparse

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
)

const wordNamespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const strictWordNamespace = "http://purl.oclc.org/ooxml/wordprocessingml/main"
const docxMainType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"

func openDOCX(data []byte) (map[string]*zip.File, error) {
	return openOfficePackage(data, "word/document.xml", docxMainType, "DOCX")
}

func openOfficePackage(data []byte, mainPart, mainType, label string) (map[string]*zip.File, error) {
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("Office 文件不是有效的压缩包，可能下载不完整、已损坏或已加密，请重新下载后上传。")
	}
	if len(reader.File) > 1024 {
		return nil, errors.New("Office 文档包含的文件条目过多，请精简后上传。")
	}
	files := map[string]*zip.File{}
	var total uint64
	for _, file := range reader.File {
		if file.Flags&1 != 0 || (file.Method != zip.Store && file.Method != zip.Deflate) {
			return nil, errors.New("不支持加密 Office 文档或该压缩方式。")
		}
		name := file.Name
		if path.IsAbs(name) || strings.Contains(name, "\\") || path.Clean(name) != strings.TrimSuffix(name, "/") || strings.HasPrefix(name, "../") || files[name] != nil {
			return nil, errors.New("Office 文档包含非法或重复的文件路径。")
		}
		if file.UncompressedSize64 > 32<<20 || total > (32<<20)-file.UncompressedSize64 {
			return nil, errors.New("Office 文档解压内容超过 32 MiB，请精简文件。")
		}
		total += file.UncompressedSize64
		if strings.HasSuffix(strings.ToLower(name), "vbaproject.bin") {
			return nil, errors.New("不支持含宏的 Office 文件。")
		}
		files[name] = file
	}
	if files[mainPart] == nil || files["[Content_Types].xml"] == nil {
		return nil, fmt.Errorf("请选择有效的 %s 文件，文件结构不匹配。", label)
	}
	contentTypes, err := readOfficePart(files["[Content_Types].xml"], 1<<20)
	if err != nil {
		return nil, err
	}
	decoder := xml.NewDecoder(bytes.NewReader(contentTypes))
	valid := false
	depth, steps := 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errors.New("Office 文档内容类型声明损坏。")
		}
		steps++
		if steps > 100000 {
			return nil, errors.New("Office 文档内容类型声明过于复杂。")
		}
		switch token.(type) {
		case xml.StartElement:
			depth++
		case xml.EndElement:
			depth--
		}
		if depth > 128 {
			return nil, errors.New("Office 文档内容类型声明嵌套过深。")
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Local == "Override" {
			if xmlAttribute(start, "PartName") == "/"+mainPart && xmlAttribute(start, "ContentType") == mainType {
				valid = true
			}
		}
	}
	if !valid {
		return nil, fmt.Errorf("不支持此文件类型，请另存为 %s。", label)
	}
	return files, nil
}

func readOfficePart(file *zip.File, limit int64) ([]byte, error) {
	if file.UncompressedSize64 > uint64(limit) {
		return nil, errors.New("Office XML 内容过大。")
	}
	reader, err := file.Open()
	if err != nil {
		return nil, errors.New("无法读取 Office 文档内容。")
	}
	defer reader.Close()
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, errors.New("Office XML 损坏或解压内容超限。")
	}
	return data, nil
}

func xmlAttribute(element xml.StartElement, name string) string {
	for _, attr := range element.Attr {
		if attr.Name.Local == name {
			return attr.Value
		}
	}
	return ""
}

func wordName(name xml.Name) bool {
	return name.Space == wordNamespace || name.Space == strictWordNamespace
}

func docxHeadingStyles(file *zip.File) (map[string]bool, error) {
	styles := map[string]bool{}
	if file == nil {
		return styles, nil
	}
	data, err := readOfficePart(file, 2<<20)
	if err != nil {
		return nil, err
	}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	id, depth, steps := "", 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errors.New("DOCX 样式 XML 损坏。")
		}
		steps++
		if steps > 100000 {
			return nil, errors.New("DOCX 样式过于复杂。")
		}
		switch token := token.(type) {
		case xml.StartElement:
			depth++
			if depth > 128 {
				return nil, errors.New("DOCX 样式嵌套过深。")
			}
			if wordName(token.Name) {
				if token.Name.Local == "style" {
					id = xmlAttribute(token, "styleId")
				}
				if token.Name.Local == "outlineLvl" {
					if level, err := strconv.Atoi(xmlAttribute(token, "val")); err == nil && level < 9 && level >= 0 {
						styles[id] = true
					}
				}
				if token.Name.Local == "name" {
					name := strings.ToLower(xmlAttribute(token, "val"))
					if strings.HasPrefix(name, "heading ") || name == "title" {
						styles[id] = true
					}
				}
			}
		case xml.EndElement:
			depth--
			if wordName(token.Name) && token.Name.Local == "style" {
				id = ""
			}
		}
	}
	return styles, nil
}

func parseDOCX(data []byte) ([]Block, error) {
	files, err := openDOCX(data)
	if err != nil {
		return nil, err
	}
	content, err := readOfficePart(files["word/document.xml"], 8<<20)
	if err != nil {
		return nil, err
	}
	styles, err := docxHeadingStyles(files["word/styles.xml"])
	if err != nil {
		return nil, err
	}
	var builder documentBlockBuilder
	var paragraph strings.Builder
	var cells []string
	var cell strings.Builder
	heading := ""
	inParagraph, inCell, inText, isHeading, list := false, false, false, false, false
	depth, deleted, steps, table, row, paragraphNumber := 0, 0, 0, 0, 0, 0
	rootSeen := false
	inTable := false
	ignoredDepth := 0
	decoder := xml.NewDecoder(bytes.NewReader(content))
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errors.New("DOCX 正文 XML 损坏。")
		}
		steps++
		if steps > 200000 {
			return nil, errors.New("DOCX 正文结构过于复杂。")
		}
		switch token := token.(type) {
		case xml.StartElement:
			depth++
			if depth > 128 {
				return nil, errors.New("DOCX 正文嵌套超过 128 层。")
			}
			if depth == 1 {
				if rootSeen || !wordName(token.Name) || token.Name.Local != "document" {
					return nil, errors.New("DOCX 正文根节点不合法。")
				}
				rootSeen = true
			}
			if ignoredDepth > 0 {
				continue
			}
			if !wordName(token.Name) {
				continue
			}
			switch token.Name.Local {
			case "document":
				if depth != 1 {
					return nil, errors.New("DOCX 正文根节点重复。")
				}
			case "drawing", "pict", "object":
				// 不恢复图像/嵌入对象；也不把文本框中的嵌套段落混入正文顺序。
				ignoredDepth = depth
			case "del":
				deleted++
			case "tbl":
				if inTable {
					return nil, errors.New("DOCX 含嵌套表格，请简化表格后上传。")
				}
				inTable = true
				table++
				row = 0
			case "tr":
				cells = nil
				row++
			case "tc":
				inCell = true
				cell.Reset()
			case "p":
				inParagraph = true
				paragraph.Reset()
				isHeading, list = false, false
				paragraphNumber++
			case "pStyle":
				id := xmlAttribute(token, "val")
				isHeading = styles[id] || strings.HasPrefix(id, "Heading") || id == "Title"
			case "outlineLvl":
				if level, err := strconv.Atoi(xmlAttribute(token, "val")); err == nil && level >= 0 && level < 9 {
					isHeading = true
				}
			case "numPr":
				list = true
			case "t":
				inText = inParagraph && deleted == 0
			case "tab":
				if inParagraph && deleted == 0 {
					paragraph.WriteByte('\t')
				}
			case "br", "cr":
				if inParagraph && deleted == 0 {
					paragraph.WriteByte('\n')
				}
			}
		case xml.CharData:
			if inText {
				if paragraph.Len()+len(token) > 1<<20 {
					return nil, errors.New("DOCX 单段文字过大。")
				}
				paragraph.Write(token)
			}
		case xml.EndElement:
			if ignoredDepth > 0 {
				if depth == ignoredDepth {
					ignoredDepth = 0
				}
				depth--
				continue
			}
			depth--
			if !wordName(token.Name) {
				continue
			}
			switch token.Name.Local {
			case "del":
				deleted--
			case "t":
				inText = false
			case "p":
				inParagraph = false
				text := strings.TrimSpace(paragraph.String())
				if isHeading && text != "" {
					if len([]rune(text)) > 200 {
						heading = string([]rune(text)[:200])
					} else {
						heading = text
					}
				}
				if list && text != "" {
					text = "• " + text
				}
				if inCell {
					if cell.Len()+len(text) > 1<<20 {
						return nil, errors.New("DOCX 表格单元格文字过大。")
					}
					if cell.Len() > 0 {
						cell.WriteByte('\n')
					}
					cell.WriteString(text)
				} else if err := builder.add(text, heading, fmt.Sprintf("第 %d 段", paragraphNumber), 0, 0); err != nil {
					return nil, err
				}
			case "tc":
				cells = append(cells, cell.String())
				inCell = false
			case "tr":
				if err := builder.add(strings.Join(cells, "\t"), heading, fmt.Sprintf("表格 %d，第 %d 行", table, row), 0, 0); err != nil {
					return nil, err
				}
			case "tbl":
				inTable = false
			}
		}
	}
	if !rootSeen {
		return nil, errors.New("DOCX 缺少有效正文。")
	}
	return builder.blocks, nil
}
