# sigma-mcp (fixed fork)

Fork of `@getguru/sigma-mcp` with a fix for the `sigma_export_data` tool.

## Bug Fix

The original package sends the `format` parameter as a plain string (e.g. `"csv"`) in the export API request body. The Sigma API expects it as an object: `{ type: "csv" }`. This caused all export calls to fail with a 400 validation error.

**Before (broken):**
```json
{ "format": "csv", "elementId": "..." }
```

**After (fixed):**
```json
{ "format": { "type": "csv" }, "elementId": "..." }
```

## Setup

Configure your MCP client with:

```json
{
  "mcpServers": {
    "sigma": {
      "command": "npx",
      "args": ["-y", "github:gdMusic/sigma-mcp-fixed"],
      "env": {
        "SIGMA_CLIENT_ID": "your_sigma_client_id_here",
        "SIGMA_CLIENT_SECRET": "your_sigma_client_secret_here",
        "SIGMA_API_BASE_URL": "https://aws-api.sigmacomputing.com"
      }
    }
  }
}
```

## Tools

- `sigma_list_workbooks` — List accessible workbooks with pagination
- `sigma_get_workbook` — Get workbook details by ID
- `sigma_list_pages` — List pages in a workbook
- `sigma_list_elements` — List elements (charts, tables, controls) on a page
- `sigma_get_element_columns` — Get column definitions for an element
- `sigma_get_element_query` — Get the SQL query behind an element
- `sigma_export_data` — Export data from a workbook element or page (CSV, JSON, PDF, PNG, XLSX)
