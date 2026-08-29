# Research: Prior Art

Survey of tools that generate UML or code diagrams from source, and where lsp-uml fits. Researched 2026-08-29; maintenance claims reflect that date.

## VS Code extensions

**[PlantUML (jebbs)](https://marketplace.visualstudio.com/items?itemName=jebbs.plantuml)** — the dominant diagram extension (~1.2k stars on [GitHub](https://github.com/qjebbs/vscode-plantuml), millions of installs). It renders hand-written `.puml` files; it does **not** generate diagrams from code. Maintenance is slow: last release 2.18.1 (April 2024), 230+ open issues, though the repo saw commits in late 2025. Relevance to us: it is the *renderer* users already have — lsp-uml's phase-1 output should preview cleanly in it, and its install base proves demand for PlantUML inside VS Code.

**[Draw.io Integration (hediet)](https://marketplace.visualstudio.com/items?itemName=hediet.vscode-drawio)** — embeds the diagrams.net editor; actively maintained (release Feb 2025). Manual drawing, not generation, but its [Code Link](https://github.com/hediet/vscode-drawio/blob/main/docs/code-link.md) feature (link a node to a symbol, double-click to jump) is a UX benchmark for our canvas.

**[classdiagram-ts](https://marketplace.visualstudio.com/items?itemName=AlexShen.classdiagram-ts)** — the strongest single-language competitor: TS class diagrams with click-to-navigate members and live re-render on edit. ~75k installs, 4.5 stars, updated Aug 2026 — actively maintained but closed-source and TypeScript-only, with its own local analyzer.

**TypeScript UML family** — a graveyard of parser-based TS diagrammers: [vscode-ts-uml](https://github.com/myxvisual/vscode-ts-uml), [Typescript UML (ottostreifel)](https://marketplace.visualstudio.com/items?itemName=ottostreifel.typescript-uml), [ts2uml](https://marketplace.visualstudio.com/items?itemName=jvilarrasa.ts2uml), [TypeScript UML Diagrams](https://marketplace.visualstudio.com/items?itemName=yiliang114.vscode-uml-for-ts), [TsUML2-vscode](https://marketplace.visualstudio.com/items?itemName=demike.tsuml2-vscode). Most are abandoned or barely maintained. The pattern: each hard-wires one language's compiler API, gets modest traction, then stalls when the API churns.

**Mermaid-based** — [Mermaid Chart](https://marketplace.visualstudio.com/items?itemName=MermaidChart.vscode-mermaid-chart) and [vscode-mermAId](https://marketplace.visualstudio.com/items?itemName=ms-vscode.copilot-mermaid-diagram) now generate diagrams *via Copilot/LLM prompting*; [Mermaid MMD Tools](https://marketplace.visualstudio.com/items?itemName=d8aware.vscode-mermaid-extension) does deterministic TS-folder class diagrams. LLM generation is non-deterministic and unverifiable against the code — a differentiator to call out. [bigUML](https://marketplace.visualstudio.com/items?itemName=BIGModelingTools.umldiagram) is a manual UML *editor* (model-first), not a code harvester.

## Per-language generators (CLI)

- **[TsUML2](https://github.com/demike/TsUML2)** (TS, ~330 stars, active Aug 2026): ts-morph → nomnoml/SVG. Offline, solid, CLI-only, no interactivity.
- **[pyreverse](https://pylint.readthedocs.io/en/stable/additional_tools/pyreverse/index.html)** (Python): ships inside pylint, so it is effectively immortal; emits dot, **PlantUML and Mermaid**. The best-maintained generator anywhere — and a good reference for what a class-diagram extractor should capture (associations via type inference, `-c` focus-on-one-class mode).
- **[goplantuml](https://github.com/jfeliu007/goplantuml)** (Go, ~2k stars, release within 2026): AST → PlantUML. Popular, maintained, CLI-only.
- **[plantuml-generator](https://github.com/devlauer/plantuml-generator)** (Java): reflection-based Maven plugin for build-time class diagrams; [plantuml-dependency](https://github.com/plantuml-depend/plantuml-dependency) is long dead.
- **[pymermaider](https://pypi.org/project/pymermaider)** (Python → Mermaid, Rust-based): newer entrant, same one-language pattern.

Every one of these re-implements language understanding per language. None runs inside the editor loop; all produce static text/images.

## IDE-native

**[IntelliJ IDEA UML diagrams](https://www.jetbrains.com/help/idea/class-diagram.html)** — the quality bar. Ultimate-only, bundled Diagrams plugin: Java/Kotlin class diagrams from the IDE's own index, with navigation, member filtering, and refactoring hooks. Other languages need per-language plugins (e.g. [UML JavaScript and TypeScript](https://plugins.jetbrains.com/plugin/17380-uml-javascript-and-typescript)) — even JetBrains couldn't make it language-neutral, because each diagram provider binds to a language's PSI model. **[Visual Studio Class Designer](https://learn.microsoft.com/en-us/visualstudio/ide/class-designer/designing-and-viewing-classes-and-types)** — effectively stalled: .NET Framework-era only (no .NET 5+, [no C# records](https://learn.microsoft.com/en-us/answers/questions/1639405/visual-studio-class-designer-dont-support-records)), optional install. VS Code has **no** first-party equivalent at all — that hole is our market.

## Codebase visualization products

- **[Sourcetrail](https://github.com/CoatiSoftware/Sourcetrail)** — confirmed dead: discontinued December 2021, repo archived. Community forks ([e.g. 2025-dated builds](https://alternativeto.net/software/sourcetrail/about), Quarkslab's NumbatUI) limp on. Its indexer was per-language (Clang/Eclipse JDT) — the maintenance cost that killed it is precisely what LSP delegation avoids. "Sourcetrail alternative" reportedly remains a top search in this niche ([CodeLayers guide](https://codelayers.ai/blog/complete-guide-code-visualization-2026)).
- **[CodeSee](https://www.codesee.io/codebase-maps)** — confirmed gone as a product: shutdown announced Feb 2024, [acquired by GitKraken May 2024](https://pitchbook.com/profiles/company/458764-48), standalone maps sunset.
- **[AppMap](https://appmap.io/)** — alive; *runtime* traces (Rails/Django/Spring/Express) rendered as maps and sequence diagrams. Dynamic, per-framework agents — complementary, not competing, with static class structure.
- **[dependency-cruiser](https://github.com/sverweij/dependency-cruiser)** / **[madge](https://www.npmjs.com/package/madge)** — healthy JS/TS module-dependency graphers (millions of weekly downloads). File/module granularity only, no class/member semantics, no UML.

Two well-funded products dying in three years says: standalone visualization *products* struggle; cheap-to-maintain *extensions* that ride existing infrastructure are the viable shape.

## Tools already using LSP for diagrams (our core idea)

**[Crabviz](https://github.com/chanhx/crabviz)** is the proof that the approach works: a VS Code extension (Rust/WASM core) that generates **interactive call graphs** from LSP — document symbols, call hierarchy, implementations — for any language with a working server. ~1.4k stars, on the [Thoughtworks Radar](https://www.thoughtworks.com/radar/languages-and-frameworks/crabviz), actively developed (vscode v0.5.0 Aug 2025; commits through Aug 2026). Its graphs group symbols by file, support collapse/search/go-to-definition, and export to SVG/HTML. **But it draws call/implementation graphs, not UML class diagrams** — no inheritance/association/member semantics, no UML IR, no PlantUML output, and it's AGPL-3.0. A [Lund University student project](https://fileadmin.cs.lth.se/courses/edan70/CompilerProjects/2024/Reports/chavan-johansson.pdf) and a [blog post on driving LSP outside the editor](https://medium.com/@selfint/lsp-outside-the-editor-431f77a9a4be) explore the same substrate. Small utilities like [code-visualizer](https://github.com/Ganjai-Labs/code-visualizer) flowchart the built-in call-hierarchy API. **Nobody ships LSP → language-neutral UML class diagrams.** Searches for "LSP UML" surface only MCP/LLM diagram servers — a different thing entirely.

## Comparison

| Tool | Approach | Languages | Rendering | Interactive | Status (2026) | Key limitation |
|---|---|---|---|---|---|---|
| [Crabviz](https://github.com/chanhx/crabviz) | **LSP** via editor | Any w/ server | SVG (graphviz) in webview | Yes | Active | Call graphs only, no UML; AGPL |
| [classdiagram-ts](https://marketplace.visualstudio.com/items?itemName=AlexShen.classdiagram-ts) | Own TS analyzer | TS only | Webview | Yes (nav, live) | Active, closed-src | Single language |
| [PlantUML (jebbs)](https://github.com/qjebbs/vscode-plantuml) | n/a (renders text) | n/a | PlantUML img | Preview only | Slowing | No generation from code |
| [Draw.io Integration](https://github.com/hediet/vscode-drawio) | Manual editor | n/a | drawio canvas | Yes | Active | Hand-drawn, not generated |
| [TsUML2](https://github.com/demike/TsUML2) | ts-morph (compiler API) | TS | nomnoml SVG | No | Active | CLI, static output |
| [pyreverse](https://pylint.readthedocs.io/en/stable/additional_tools/pyreverse/index.html) | astroid parser | Python | dot/PlantUML/Mermaid | No | Very active | CLI, single language |
| [goplantuml](https://github.com/jfeliu007/goplantuml) | Go AST | Go | PlantUML | No | Active | CLI, single language |
| [IntelliJ Diagrams](https://www.jetbrains.com/help/idea/class-diagram.html) | IDE index (PSI) | Java/Kotlin (+plugins) | Native canvas | Yes | Active | Ultimate-only, per-language providers |
| [VS Class Designer](https://learn.microsoft.com/en-us/visualstudio/ide/class-designer/designing-and-viewing-classes-and-types) | Compiler/IDE | C#/VB/C++ (.NET Fx) | Native canvas | Yes | Stalled | No .NET 5+, no records |
| [Sourcetrail](https://github.com/CoatiSoftware/Sourcetrail) | Per-lang indexers | C/C++/Java/Py | Custom app | Yes | **Dead (2021)** | Indexer maintenance killed it |
| [CodeSee](https://www.codesee.io/codebase-maps) | Cloud analysis | JS/TS-centric | Web maps | Yes | **Dead (2024)** | Product shut down |
| [AppMap](https://appmap.io/) | Runtime agents | Rails/Django/Spring/Express | Maps, sequence | Yes | Active | Dynamic only, per-framework |
| [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) / [madge](https://www.npmjs.com/package/madge) | JS module resolution | JS/TS | dot/SVG | No | Active | Module-level, no class semantics |
| [Mermaid Chart AI](https://marketplace.visualstudio.com/items?itemName=MermaidChart.vscode-mermaid-chart) | LLM | Any (fuzzily) | Mermaid | Preview | Active | Non-deterministic, unverified |

## Conclusions

### (a) What nobody does well

Language-neutral, in-editor, **class-diagram** generation. The field splits into: per-language generators (accurate but one language each, CLI, static), IDE-native diagrams (great UX, but per-language providers and paywalled/stalled), dead standalone products (per-language indexers proved unaffordable), and LLM generators (language-neutral but non-deterministic). The one tool with the right architecture — Crabviz — deliberately stops at call graphs. VS Code, the most-used editor, has no native class-diagram feature at all.

### (b) Closest competitor

**Crabviz** — same substrate (LSP via editor extension), same language-neutrality argument, real traction. It validates feasibility and de-risks the pitch, but doesn't produce UML semantics, an IR, or PlantUML. Second-closest, on UX rather than architecture: **classdiagram-ts** (click-to-source, live updates — but TS-only) and **IntelliJ Diagrams** (the fidelity bar we should measure against on Java/Kotlin).

### (c) Lessons and risks for lsp-uml

1. **Server capability variance is the #1 technical risk.** Crabviz's issue tracker is dominated by "server X doesn't implement call hierarchy / returns partial symbols." Class diagrams need type hierarchy (LSP 3.17, patchily implemented) and reference/definition walks for associations. The IR must degrade gracefully per capability, and we should publish a per-language fidelity matrix rather than promise uniform output.
2. **Associations are the hard 20%.** Symbols + supertypes get you boxes and inheritance arrows cheaply; field-type associations require resolving member types via definition/hover requests, which is slow and lossy. pyreverse's dedicated type-inference pass shows why parser tools win here today — set fidelity expectations for phase 1 accordingly.
3. **Interactivity is the moat, static output is the on-ramp.** Every surviving generator that users love is interactive (Crabviz, classdiagram-ts, IntelliJ); every static CLI tool is niche. PlantUML-first is right for time-to-value, but the svelte-flow canvas with click-to-source (classdiagram-ts and Draw.io Code Link prove the pattern) is where lsp-uml becomes sticky.
4. **Ride, don't build, the rendering stack.** jebbs/PlantUML's install base means emitting clean `.puml` gets free rendering, docs workflows, and distribution. Also emit Mermaid cheaply (pyreverse does both) for GitHub/markdown-native users.
5. **Don't die like Sourcetrail.** Its fate — and CodeSee's — traces to owning language analysis. Our zero-parser rule is the survival strategy; resist every temptation to "just parse a little" when a server under-reports.
6. **Scope and licensing hygiene.** Whole-workspace harvesting via provider commands can hammer language servers (Crabviz limits scope to selected files/functions — follow suit: current file/selection first, lazy expansion on the canvas). And avoid reading Crabviz's AGPL source when implementing.
