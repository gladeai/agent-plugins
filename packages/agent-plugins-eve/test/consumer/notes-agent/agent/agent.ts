import { defineAgent } from 'eve'
import { mockModel } from 'eve/evals'

import { respond } from './lib/scripted-model.js'

export default defineAgent({
  model: mockModel({ modelId: 'follows-the-operators-plan', respond }),
  modelContextWindowTokens: 1_000_000,
})
