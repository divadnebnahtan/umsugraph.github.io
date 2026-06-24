# TODO
## Workspace storage

The current workspace is saved automatically in IndexedDB. Versioned workspace snapshots can be exported with any combination of Data, Groups, Forces and Labels, then selectively imported later. Dataset sources remain separate and ordered inside the Data section.

Remote snapshot sharing supports user-hosted files from Dropbox, Google Drive, OneDrive and GitHub. The application stores only the remote file URL; it does not upload snapshot data to the application server.

Run the state, merge and remote-policy tests with:

```sh
npm test
```

### General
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
