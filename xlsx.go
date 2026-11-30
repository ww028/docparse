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
	"unicode/utf8"
)

const xlsxMainType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
const sheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const strictSheetNamespace = "http://purl.oclc.org/ooxml/spreadsheetml/main"

// 在 Unmarshal 前统一限制 XML 深度/token，外部关系只验证、不访问。
func decodeOfficeXML(file *zip.File, destination any) error {
	if file == nil {
		return errors.New("XLSX 缺少必需的 XML 内容。")
	}
	data, err := readOfficePart(file, 8<<20)
	if err != nil {
		return err
	}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	depth, steps := 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return errors.New("XLSX XML 损坏。")
		}
		steps++
		switch token.(type) {
		case xml.StartElement:
			depth++
		case xml.EndElement:
			depth--
		}
		if depth > 128 || steps > 200000 {
			return errors.New("XLSX XML 结构超过解析限制。")
		}
	}
	if err := xml.Unmarshal(data, destination); err != nil {
		return errors.New("XLSX XML 内容损坏。")
	}
	return nil
}

type spreadsheetText struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (s spreadsheetText) value() string {
	var out strings.Builder
	out.WriteString(s.Text)
	for _, run := range s.Runs {
		out.WriteString(run.Text)
	}
	return out.String()
}

func parseXLSX(data []byte) ([]Block, error) {
	files, err := openOfficePackage(data, "xl/workbook.xml", xlsxMainType, "XLSX")
	if err != nil {
		return nil, err
	}
	var workbook struct {
		XMLName xml.Name
		Sheets  []struct {
			Name string `xml:"name,attr"`
			ID   string `xml:"id,attr"`
		} `xml:"sheets>sheet"`
	}
	if err := decodeOfficeXML(files["xl/workbook.xml"], &workbook); err != nil {
		return nil, err
	}
	if workbook.XMLName.Local != "workbook" || (workbook.XMLName.Space != sheetNamespace && workbook.XMLName.Space != strictSheetNamespace) || len(workbook.Sheets) == 0 || len(workbook.Sheets) > 100 {
		return nil, errors.New("XLSX 工作簿无效或工作表超过 100 个。")
	}
	var relations struct {
		Items []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
			Mode   string `xml:"TargetMode,attr"`
			Type   string `xml:"Type,attr"`
		} `xml:"Relationship"`
	}
	if err := decodeOfficeXML(files["xl/_rels/workbook.xml.rels"], &relations); err != nil {
		return nil, err
	}
	targets := map[string]string{}
	for _, rel := range relations.Items {
		if rel.Mode == "External" {
			continue
		}
		if !strings.HasSuffix(rel.Type, "/worksheet") {
			continue
		}
		target := path.Clean(path.Join("xl", rel.Target))
		if strings.HasPrefix(rel.Target, "/") {
			target = strings.TrimPrefix(path.Clean(rel.Target), "/")
		}
		if !strings.HasPrefix(target, "xl/") || strings.Contains(rel.Target, "\\") || targets[rel.ID] != "" {
			return nil, errors.New("XLSX 工作表关系非法或重复。")
		}
		targets[rel.ID] = target
	}
	var shared struct {
		Items []spreadsheetText `xml:"si"`
	}
	if files["xl/sharedStrings.xml"] != nil {
		if err := decodeOfficeXML(files["xl/sharedStrings.xml"], &shared); err != nil {
			return nil, err
		}
	}
	var builder documentBlockBuilder
	seen := map[string]bool{}
	sheetNames := map[string]bool{}
	for _, sheet := range workbook.Sheets {
		if strings.TrimSpace(sheet.Name) == "" || utf8.RuneCountInString(sheet.Name) > 200 || sheetNames[sheet.Name] {
			return nil, errors.New("XLSX 工作表名称为空、重复或过长。")
		}
		sheetNames[sheet.Name] = true
		target := targets[sheet.ID]
		if target == "" || seen[target] {
			return nil, errors.New("XLSX 工作表引用缺失、重复或指向外部资源。")
		}
		seen[target] = true
		var worksheet struct {
			XMLName xml.Name
			Rows    []struct {
				Number int `xml:"r,attr"`
				Cells  []struct {
					Ref     string          `xml:"r,attr"`
					Type    string          `xml:"t,attr"`
					Value   string          `xml:"v"`
					Formula string          `xml:"f"`
					Inline  spreadsheetText `xml:"is"`
				} `xml:"c"`
			} `xml:"sheetData>row"`
		}
		if err := decodeOfficeXML(files[target], &worksheet); err != nil {
			return nil, err
		}
		if worksheet.XMLName.Local != "worksheet" || (worksheet.XMLName.Space != sheetNamespace && worksheet.XMLName.Space != strictSheetNamespace) {
			return nil, errors.New("XLSX 工作表根节点不合法。")
		}
		lastRow := 0
		for _, row := range worksheet.Rows {
			if row.Number <= lastRow || row.Number > 1048576 {
				return nil, errors.New("XLSX 行号非法或顺序重复。")
			}
			lastRow = row.Number
			var cells []string
			lastColumn := 0
			for _, cell := range row.Cells {
				column, number, err := spreadsheetCellPosition(cell.Ref)
				if err != nil || number != row.Number || column <= lastColumn {
					return nil, errors.New("XLSX 单元格位置非法或顺序重复。")
				}
				lastColumn = column
				value := cell.Value
				switch cell.Type {
				case "s":
					index, err := strconv.Atoi(value)
					if err != nil || index < 0 || index >= len(shared.Items) {
						return nil, errors.New("XLSX 共享字符串索引无效。")
					}
					value = shared.Items[index].value()
				case "inlineStr":
					value = cell.Inline.value()
				case "b":
					if value == "1" {
						value = "TRUE"
					} else if value == "0" {
						value = "FALSE"
					} else {
						return nil, errors.New("XLSX 布尔值无效。")
					}
				case "", "n", "str", "e", "d":
				default:
					return nil, errors.New("XLSX 单元格类型不受支持。")
				}
				if cell.Formula != "" {
					if value == "" {
						value = "无缓存结果"
					}
					value += "（公式：" + cell.Formula + "；未重新计算）"
				}
				if value != "" {
					cells = append(cells, cell.Ref+"="+value)
				}
			}
			if err := builder.add(strings.Join(cells, "\t"), sheet.Name, fmt.Sprintf("工作表「%s」，第 %d 行", sheet.Name, row.Number), 0, 0); err != nil {
				return nil, err
			}
		}
	}
	return builder.blocks, nil
}

func spreadsheetCellPosition(ref string) (column, row int, err error) {
	i := 0
	for i < len(ref) && ref[i] >= 'A' && ref[i] <= 'Z' {
		column = column*26 + int(ref[i]-'A') + 1
		if column > 16384 {
			return 0, 0, errors.New("column out of range")
		}
		i++
	}
	row, err = strconv.Atoi(ref[i:])
	if err != nil || i == 0 || row < 1 || row > 1048576 {
		return 0, 0, errors.New("invalid cell reference")
	}
	return column, row, nil
}
