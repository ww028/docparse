// tsc 不处理 CSS，构建后将样式文件复制到 dist/styles（组件运行时按相对路径引用）。
import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('dist/styles', { recursive: true });
cpSync('src/styles', 'dist/styles', { recursive: true });
console.log('styles copied to dist/styles');
