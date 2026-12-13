import { SCOPE } from '../../utils/oauth'

/** RFC 9728: tells MCP clients which authorization server signs them in for /mcp. Public. */
export default defineEventHandler(() => ({
  resource: mcpResource(),
  authorization_servers: [publicUrl()],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'Vigil',
}))
