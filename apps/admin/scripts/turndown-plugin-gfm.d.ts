/**
 * turndown-plugin-gfm 没有自带类型声明；这里只声明本项目用到的部分。
 */
declare module 'turndown-plugin-gfm' {
  import type TurndownService from 'turndown'

  export const gfm: (service: TurndownService) => void
  export const tables: (service: TurndownService) => void
  export const strikethrough: (service: TurndownService) => void
  export const highlightedCodeBlock: (service: TurndownService) => void
  export const taskListItems: (service: TurndownService) => void
}
