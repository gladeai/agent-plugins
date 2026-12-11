import agentPlugin from '@gladeai/agent-plugins-eve'
import * as changelogPlugin from 'changelog-guidance/artifact'

// This plugin takes no input, so the mount reads none. It delivers one instruction,
// which needs no sandbox, and this agent declares none.
export default agentPlugin({ plugin: changelogPlugin })
