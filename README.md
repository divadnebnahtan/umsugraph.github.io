# TODO

- get node/link font family, font size and opacity feedback
- hover effects
- mobile: needs to be able to drag nodes when zoomed out
  - expand hitbox when zoomed out
  - just pick the nearest node within a certain distance?

### Sidebar
- add functionality to reset/auto/update buttons
  - should the buttons be for each section instead?
  - feature put on hold for now
  - edit: no auto/update buttons but a global reset button
- Keys like slash should not do anything if a text input is focused

### Forces
- lots and lots of sliders
- should we store the node positions in local storage?

### Groups
- should forces apply to specific groups?
- popup design needs to be reworked. think about it more

### Labels
- sliders for font size and opacity for nodes and links based on zoom level
- cbs allowing for full theme customisation

### Data (Sidebar)
- think about ways to improve each entry in the dataset list
  - do they really need to be renamable?
  - should each dataset have a download button or leave it all to the storage section?
- Important: Merge needs to be more robust - breaks when you add incremental files without the base file

### Data (Generation)
- improve desc_html on data side
    - add bolding, links, etc
    - images
- clubs seeking affiliation have 'unaffiliated' tag

### Search
- get feedback on general styling
- fuzzy search. do i even need it?
- advanced filters (tags, degree, ...)
- temp highlight search result node
- clear search when datasets updated?

## Module boundaries

`index.js` connects the UI and graph renderer. `graph-data.js` transforms datasets, `workspace-state.js` handles serializable workspace state, and `workspace-storage.js` owns browser persistence. Keep these modules independent of page markup so their Node tests remain usable. `api/proxy.js` provides the hosted proxy. Page styles and the favicon live under `assets/`; imported datasets remain workspace data rather than static application assets. Run `npm test` for the existing data, storage, and proxy checks.
