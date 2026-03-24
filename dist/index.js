#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema, } from "@modelcontextprotocol/sdk/types.js";
// --- OAuth2 token cache ---
let cachedToken = null;
let tokenExpiresAt = 0;
function getBaseUrl() {
    const url = process.env.SIGMA_API_BASE_URL?.trim();
    if (!url) {
        throw new Error("SIGMA_API_BASE_URL is not set. Set it in the environment or MCP client config. Find your base URL in Administration > Developer Access.");
    }
    return url.replace(/\/+$/, "");
}
async function getAccessToken() {
    if (cachedToken && Date.now() < tokenExpiresAt - 300_000) {
        return cachedToken;
    }
    const clientId = process.env.SIGMA_CLIENT_ID?.trim();
    const clientSecret = process.env.SIGMA_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
        throw new Error("SIGMA_CLIENT_ID and SIGMA_CLIENT_SECRET must be set. Generate credentials in Administration > APIs & Embed Secrets.");
    }
    const baseUrl = getBaseUrl();
    const res = await fetch(`${baseUrl}/v2/auth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=client_credentials&client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}`,
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Sigma auth failed (${res.status}): ${text}`);
    }
    const data = (await res.json());
    cachedToken = data.access_token;
    tokenExpiresAt = Date.now() + data.expires_in * 1000;
    return cachedToken;
}
async function sigmaFetch(path, init) {
    const token = await getAccessToken();
    const baseUrl = getBaseUrl();
    const url = path.startsWith("http") ? path : `${baseUrl}${path}`;
    return fetch(url, {
        ...init,
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            ...init?.headers,
        },
    });
}
function errResponse(msg) {
    return {
        content: [{ type: "text", text: msg }],
        isError: true,
    };
}
function okResponse(text) {
    return { content: [{ type: "text", text }] };
}
async function pollExportDownload(queryId) {
    const maxAttempts = 10;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const delay = Math.min(1000 * (attempt + 1), 5000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        const res = await sigmaFetch(`/v2/query/${encodeURIComponent(queryId)}/download`);
        if (res.ok) {
            return await res.text();
        }
        // Non-200 responses that aren't "still processing" are terminal errors
        if (res.status !== 202 && res.status !== 404) {
            const text = await res.text();
            throw new Error(`Export download failed (${res.status}): ${text}`);
        }
    }
    throw new Error(`Export timed out after ${maxAttempts} polling attempts for queryId: ${queryId}. You can retry the download manually with GET /v2/query/${queryId}/download`);
}
const server = new Server({ name: "sigma-mcp", version: "0.0.2" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: "sigma_list_workbooks",
                description: "List Sigma workbooks accessible to the authenticated user. Supports pagination.",
                inputSchema: {
                    type: "object",
                    properties: {
                        limit: {
                            type: "number",
                            description: "Results per page (max 1000, default 50)",
                        },
                        page: {
                            type: "string",
                            description: "Pagination token from a previous response's nextPage field",
                        },
                    },
                },
            },
            {
                name: "sigma_get_workbook",
                description: "Get details for a specific Sigma workbook by ID.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID (from sigma_list_workbooks)",
                        },
                    },
                    required: ["workbook_id"],
                },
            },
            {
                name: "sigma_list_pages",
                description: "List pages in a Sigma workbook.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID",
                        },
                    },
                    required: ["workbook_id"],
                },
            },
            {
                name: "sigma_list_elements",
                description: "List elements (charts, tables, controls) on a workbook page.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID",
                        },
                        page_id: {
                            type: "string",
                            description: "Page ID (from sigma_list_pages)",
                        },
                    },
                    required: ["workbook_id", "page_id"],
                },
            },
            {
                name: "sigma_get_element_columns",
                description: "List columns for a workbook element.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID",
                        },
                        element_id: {
                            type: "string",
                            description: "Element ID (from sigma_list_elements)",
                        },
                    },
                    required: ["workbook_id", "element_id"],
                },
            },
            {
                name: "sigma_get_element_query",
                description: "Get the SQL query behind a workbook element. Useful for understanding data logic.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID",
                        },
                        element_id: {
                            type: "string",
                            description: "Element ID (from sigma_list_elements)",
                        },
                    },
                    required: ["workbook_id", "element_id"],
                },
            },
            {
                name: "sigma_export_data",
                description: "Export data from a workbook. Starts an export, polls until ready, and returns the data. For CSV/JSON formats the content is returned directly. For binary formats (PDF, PNG, XLSX) a download URL is provided.",
                inputSchema: {
                    type: "object",
                    properties: {
                        workbook_id: {
                            type: "string",
                            description: "Workbook UUID",
                        },
                        element_id: {
                            type: "string",
                            description: "Element ID to export (optional; exports whole workbook/page if omitted)",
                        },
                        page_id: {
                            type: "string",
                            description: "Page ID to export (optional)",
                        },
                        format: {
                            type: "string",
                            description: "Export format: csv, json, xlsx, pdf, or png (default: csv)",
                            enum: ["csv", "json", "xlsx", "pdf", "png"],
                        },
                        row_limit: {
                            type: "number",
                            description: "Max rows to export (up to 1,000,000)",
                        },
                        offset: {
                            type: "number",
                            description: "Starting row offset for batched exports",
                        },
                    },
                    required: ["workbook_id"],
                },
            },
        ],
    };
});
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const raw = (args ?? {});
    try {
        if (name === "sigma_list_workbooks") {
            const limit = raw.limit;
            const page = raw.page;
            const params = new URLSearchParams();
            if (limit != null)
                params.set("limit", String(limit));
            if (page)
                params.set("page", page);
            const qs = params.toString();
            const res = await sigmaFetch(`/v2/workbooks${qs ? `?${qs}` : ""}`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_get_workbook") {
            const workbookId = raw.workbook_id;
            if (!workbookId) {
                return errResponse("Error: 'workbook_id' is required.");
            }
            const res = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_list_pages") {
            const workbookId = raw.workbook_id;
            if (!workbookId) {
                return errResponse("Error: 'workbook_id' is required.");
            }
            const res = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}/pages`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_list_elements") {
            const workbookId = raw.workbook_id;
            const pageId = raw.page_id;
            if (!workbookId || !pageId) {
                return errResponse("Error: 'workbook_id' and 'page_id' are required.");
            }
            const res = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}/pages/${encodeURIComponent(pageId)}/elements`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_get_element_columns") {
            const workbookId = raw.workbook_id;
            const elementId = raw.element_id;
            if (!workbookId || !elementId) {
                return errResponse("Error: 'workbook_id' and 'element_id' are required.");
            }
            const res = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}/elements/${encodeURIComponent(elementId)}/columns`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_get_element_query") {
            const workbookId = raw.workbook_id;
            const elementId = raw.element_id;
            if (!workbookId || !elementId) {
                return errResponse("Error: 'workbook_id' and 'element_id' are required.");
            }
            const res = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}/elements/${encodeURIComponent(elementId)}/query`);
            const text = await res.text();
            if (!res.ok) {
                return errResponse(`Sigma API error (${res.status}): ${text}`);
            }
            return okResponse(text || "{}");
        }
        if (name === "sigma_export_data") {
            const workbookId = raw.workbook_id;
            if (!workbookId) {
                return errResponse("Error: 'workbook_id' is required.");
            }
            const elementId = raw.element_id;
            const pageId = raw.page_id;
            const format = raw.format ?? "csv";
            const rowLimit = raw.row_limit;
            const offset = raw.offset;
            // FIX: The Sigma API expects format as an object { type: "csv" },
            // not a plain string "csv". The original code passed the string directly
            // which caused a 400 validation error.
            const body = {
                format: { type: format },
            };
            if (elementId)
                body.elementId = elementId;
            if (pageId)
                body.pageId = pageId;
            if (rowLimit != null)
                body.rowLimit = rowLimit;
            if (offset != null)
                body.offset = offset;
            const exportRes = await sigmaFetch(`/v2/workbooks/${encodeURIComponent(workbookId)}/export`, { method: "POST", body: JSON.stringify(body) });
            const exportText = await exportRes.text();
            if (!exportRes.ok) {
                return errResponse(`Sigma export error (${exportRes.status}): ${exportText}`);
            }
            const exportData = JSON.parse(exportText);
            if (!exportData.queryId) {
                return errResponse(`Sigma export did not return a queryId: ${exportText}`);
            }
            const binaryFormats = ["xlsx", "pdf", "png"];
            if (binaryFormats.includes(format)) {
                // For binary formats, return the download info rather than binary content
                const baseUrl = getBaseUrl();
                return okResponse(JSON.stringify({
                    message: `Export started. Download the ${format.toUpperCase()} file when ready.`,
                    queryId: exportData.queryId,
                    downloadUrl: `${baseUrl}/v2/query/${exportData.queryId}/download`,
                }));
            }
            // For text formats (csv, json), poll and return the content
            const content = await pollExportDownload(exportData.queryId);
            return okResponse(content);
        }
        return errResponse(`Unknown tool: ${name}`);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return errResponse(`Error: ${msg}`);
    }
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map