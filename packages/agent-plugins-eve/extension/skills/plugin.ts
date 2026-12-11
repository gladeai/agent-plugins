import { defineDynamic } from 'eve/skills'

import { skillsOf } from '../lib/prepared-snapshot.js'
import { currentSnapshot } from '../lib/turn.js'

export default defineDynamic((ctx) => skillsOf(currentSnapshot(ctx.turn)))
