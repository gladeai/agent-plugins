// Types for `import files from './skill?agent-files'`, provided by the
// `@gladeai/agent-plugins/rolldown` build plugin. Reference with
// `"types": ["@gladeai/agent-plugins/client"]`.
declare module '*?agent-files' {
  const files: import('@gladeai/agent-plugins').SkillFiles
  export default files
}
