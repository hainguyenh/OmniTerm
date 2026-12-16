# Markdown Explorer preview

The bundled `omniterm.markdown-explorer` plugin adds the reading layout and
heading outline to the existing Markdown document viewer. The standalone
[Markdown Explorer](https://github.com/the-long-ride/markdown-explorer) reader
inspired the layout, but its app, runtime and filesystem integrations are not
embedded. OmniTerm uses its own sanitized renderer, source sync, local image
handling and offline Mermaid diagrams. In the workbench reader, a Markdown image is
represented by its alt text rather than fetching its URL. No new dependencies, permissions or
background requests are required.

## Acceptance checks

1. Open a Markdown file in Preview or Split. The default (including settings
   from an earlier version) shows **On this page** when headings exist.
2. Go to one of two same-named headings. The chosen heading scrolls into
   view in this document, not a different tab. Confirm that heading order
   follows the preview and the outline can collapse. A heading-free document
   has no empty panel. Editor Only has no preview.
3. While a preview is open, turn off **Use Markdown Explorer preview** in
   **Settings > Languages & Frameworks > Markdown**. The reading column and
   outline go away without replacing the document. Turn it on again, then
   disable the plugin in **Settings > Plugins** to get the same fallback.
   Both preferences keep their values across restarts.
4. Verify that find, local links, scroll sync and offline Mermaid still work.
   No new remote images, HTML scripts or external assets load automatically
   from the outline.
