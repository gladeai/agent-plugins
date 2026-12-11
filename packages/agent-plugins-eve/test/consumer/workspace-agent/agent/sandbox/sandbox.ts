import { defineSandbox } from 'eve/sandbox'

import { HostDirectorySandbox } from '../lib/host-directory-sandbox.js'

const root = process.env.EVE_QUALIFICATION_SANDBOX_ROOT
if (!root) {
  throw new Error(
    'Set EVE_QUALIFICATION_SANDBOX_ROOT to the directory that holds the sandboxes.',
  )
}

export const environment = HostDirectorySandbox.environment({ root })
export default defineSandbox(() => environment.open())
