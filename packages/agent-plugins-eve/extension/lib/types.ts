// The types an agent's own code may name when it writes helpers around a mount:
//
//   import type { PreparedReceipt, ReadInput } from '@gladeai/agent-plugins-eve/types'
//
// The package's root exports the mount factory alone, because `eve extension
// build` writes that entry. This module has no runtime content.
export type {
  AgentPluginMount,
  InputSchema,
  InputSchemaIssue,
  InputSchemaResult,
  JsonValue,
  PreparedReceipt,
  ReadInput,
} from '../extension.js'
