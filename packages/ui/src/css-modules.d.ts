declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}

/** 全局样式（如 katex 字体与公式布局），由打包器处理。 */
declare module '*.css';
