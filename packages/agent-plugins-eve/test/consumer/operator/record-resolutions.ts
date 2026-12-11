// Preloaded into every eve process of a run (`--import`). It records, as Node
// resolves it, each import of the contract package that the adapter keeps as an
// installed dependency, so the operator can say which files actually ran.
import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

const record = process.env.EVE_QUALIFICATION_RESOLUTIONS
if (record)
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context)
      if (/^@gladeai\/agent-plugins(?:\/|$)/.test(specifier))
        appendFileSync(
          record,
          JSON.stringify({
            specifier,
            from: context.parentURL,
            to: resolved.url,
          }) + '\n',
        )
      return resolved
    },
  })
