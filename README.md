# Copilot Connection Gallery: what it is, our connectors and the tech

Public GitHub Pages site: https://krishnadistributedcomputing.github.io/copilot-connection-gallery-pages/

This is a static site (plain HTML, CSS and JavaScript) that runs working browser demos of three Microsoft 365 Copilot connector products and explains how the whole setup fits together.

- **CRA Charity & Tax**: CRA 2025 List of charities (about 79,000 registered charities with T3010 financials) and CRA GST/HST statistics 2020 to 2024. MCP endpoint: https://cra-tax-mcp-kvenk.azurewebsites.net/api/mcp
- **Restaurant Inspections**: Toronto Public Health DineSafe inspection records. MCP endpoint: https://restaurant-inspections-mcp-kvenk.azurewebsites.net/mcp
- **Canadian Food & Safety**: CFIA food recalls and allergy alerts, Health Canada Canadian Nutrient File, Open Food Facts packaged products, and Statistics Canada monthly average retail food prices. MCP endpoint: https://food-mcp-kvenk.azurewebsites.net/mcp

## Pages

- `index.html`: landing page, in this order: (1) what Microsoft's Copilot Connection Gallery is, with Microsoft Learn sources, (2) the three connectors, (3) purpose note, (4) how customers use it in Copilot chat, Excel and PowerPoint, (5) the tech: live demo, MCP console, Microsoft 365 architecture, technical details, links and source code
- `cra-charity-tax.html`: CRA Charity & Tax page (deep navy #062f65 with gold #c39f65, `logo-cra.svg`)
- `restaurant-inspections.html`: Restaurant Inspections page (teal #01675a / #008286, `logo-restaurant.svg`)
- `food-data-safety.html`: Canadian Food & Safety page (slate navy #12324a to deep teal #01675a with a gold leaf, `logo-food.svg`, script `food.js`). Its CSV links use the service's GET `/api/v1/export.csv` endpoint.

Each product page has a live demo of that product, "Download for Excel (CSV)" buttons that save the current results as UTF-8 CSV (with BOM), Excel and PowerPoint steps, a Microsoft 365 overview, and Copilot app package steps.

## What the demo does

From the browser, the page calls the live MCP services with HTTP POST JSON-RPC (MCP over Streamable HTTP):

1. initialize, then the notifications/initialized notice
2. tools/list, shown under "MCP tools on this server"
3. tools/call for each button

CRA Charity & Tax:

- Search charities by name or business number, optionally filtered by province (search_charities). The page loads "food bank" on open.
- Open one charity for its address, designation, category, latest T3010 financial lines and programs (get_charity).
- Charity totals by province, category or designation (charity_totals).
- GST/HST 2024 summary table by jurisdiction, sector or legal entity (gst_hst_stats).

Restaurant Inspections:

- Search establishments by name, street or postal code, optionally by latest status (search_establishments). The page loads "pizza" on open.
- Inspection history for one establishment, with infractions and severity (get_inspection_history).
- Recent Conditional Pass and Closed inspections (list_recent_enforcement).
- Dataset counts and date range (get_dataset_info).

The MCP console shows the last JSON-RPC request and response, and lets you send your own request. JSON responses are read directly; if a server answers with a Server-Sent Events stream, the page reads the JSON-RPC message out of it. Errors are shown in the page.

The site holds no copy of the data and no secrets. The servers allow cross-origin browser calls (Access-Control-Allow-Origin: *).

## Why opening an MCP endpoint in a browser shows an error

A browser opens a URL with GET. These servers expect POST with a JSON-RPC body and do not open a streaming GET channel, so they answer GET with HTTP 405 and a message such as "Use POST with a JSON-RPC body." That is expected and does not mean the service is down.

## Publication status

These connectors are hosted by Krishna. None of them has been submitted to Microsoft's partner connectors gallery, because the Partner Center account is not enrolled in the Microsoft 365 and Copilot program.

## Files

- index.html: landing page (see Pages above)
- app.js: browser MCP client and rendering
- styles.css: shared brand colours (navy #062f65, teal #008286 and #01675a, gold #c39f65 sparingly)
- .nojekyll: serve files as they are

## Related links

- Gallery: https://copilot-connection-gallery-kvenk.azurewebsites.net/
- CRA source: https://github.com/KrishnaDistributedcomputing/cra-tax-copilot
- Restaurant source: https://github.com/KrishnaDistributedcomputing/restaurant-inspections-copilot
- Food source: https://github.com/KrishnaDistributedcomputing/food-mcp-copilot

Created by Krishna.
