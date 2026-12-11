import { defineDynamic } from 'eve/instructions'

import { instructionsOf } from '../lib/prepared-snapshot.js'
import { currentSnapshot } from '../lib/turn.js'

export default defineDynamic((ctx) => instructionsOf(currentSnapshot(ctx.turn)))
