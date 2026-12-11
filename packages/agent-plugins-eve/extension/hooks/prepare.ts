import { defineHook } from 'eve/hooks'

import { prepareTurn } from '../lib/turn.js'

export default defineHook({ events: { 'turn.started': prepareTurn } })
