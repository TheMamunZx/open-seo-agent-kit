/**
 * Open SEO MCP — Public API
 */

export {
  OPEN_SEO_MCP_SERVER_INFO,
  OPEN_SEO_AUDIT_TOOL_NAME,
  OPEN_SEO_AUDIT_INPUT_SCHEMA,
  createOpenSeoMcpServer,
  serializeAuditResultJson,
  type OpenSeoAuditInput,
  type CreateOpenSeoMcpServerOptions,
} from './server.js';

export { startStdioServer } from './main.js';
