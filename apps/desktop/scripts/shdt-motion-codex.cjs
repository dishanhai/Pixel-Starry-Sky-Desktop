// Test child only. Let the normal launcher run node --version, then redirect node app-server
// to the existing stream fixture. Never put a shim, setting, or state in the user's Codex home.
const { registerHooks } = require('node:module')
const { basename, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const fixture = pathToFileURL(resolve(__dirname, '../../../packages/engine/test/fakes/fake-codex.mjs')).href
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL && basename(specifier) === 'app-server') return { url: fixture, shortCircuit: true }
    return next(specifier, context)
  },
})
