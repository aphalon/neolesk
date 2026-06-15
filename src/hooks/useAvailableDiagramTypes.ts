import { useEffect, useState } from 'react';
import { canRenderLocally } from '../engines';
import type { DiagramTypeMap } from '../types';

/**
 * Minimal probe payloads for each server-side diagram type.
 * Small enough to render in < 500 ms, syntactically valid so the server
 * returns 200 (not a parse error 400) when the tool is available.
 */
const PROBE_PAYLOADS: Record<string, string> = {
    actdiag:     'actdiag { A -> B }',
    blockdiag:   'blockdiag { A -> B }',
    bpmn:        '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="p"/></definitions>',
    c4plantuml:  '@startuml\nPerson(u,"U")\n@enduml',
    d2:          'a -> b',
    ditaa:       '+--+\n|  |\n+--+',
    erd:         '[A]\n[B]\nA *--* B',
    excalidraw:  '{"type":"excalidraw","version":2,"elements":[],"appState":{"viewBackgroundColor":"#fff"}}',
    graphviz:    'digraph{a->b}',
    nwdiag:      'nwdiag{network{A;B;}}',
    packetdiag:  'packetdiag{0-7:A;8-15:B;}',
    pikchr:      'arrow right 100%',
    plantuml:    '@startuml\nA->B\n@enduml',
    rackdiag:    'rackdiag{rack{A;B;}}',
    seqdiag:     'seqdiag{A->B;}',
    structurizr: 'workspace{model{s=softwareSystem"S"}}',
    svgbob:      'A -> B',
    symbolator:  'module test();endmodule',
    tikz:        '\\begin{tikzpicture}\\draw(0,0)--(1,0);\\end{tikzpicture}',
    umlet:       '<diagram><element><type>UMLClass</type><coordinates><x>0</x><y>0</y><w>100</w><h>50</h></coordinates><panel_attributes>A</panel_attributes></element></diagram>',
    wireviz:     'connectors:\n  X1:\n    pincount: 1\ncables:\n  W1:\n    wirecount: 1\nconnections:\n  -\n    - X1: [1]\n    - W1: [1]',
    diagramsnet: '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>',
};

/**
 * Determines which diagram types to expose in the UI.
 *
 * Priority order:
 *   1. Build-time env var  NEOLESK_DIAGRAM_TYPES  (comma-separated list)
 *      Set in .env or passed to `vite build`. Always wins. No probing done.
 *   2. Runtime config.json  `diagramTypes` array
 *      Useful for self-hosted deployments that write config.json at deploy time.
 *   3. Auto-probe: sends a tiny test render to the Kroki server for each
 *      non-locally-rendered diagram type. Types that return HTTP 200 are kept;
 *      types that 500 (binary not installed) are hidden. Locally-rendered types
 *      (mermaid, nomnoml, wavedrom, vega, bytefield, dbml) are always included.
 *      Only runs when a custom (non-kroki.io) server is configured.
 *   4. Full list — shown when pointing at the public API or before probing ends.
 */
export function useAvailableDiagramTypes(
    allTypes: DiagramTypeMap,
    renderUrl: string,
): DiagramTypeMap {
    const [available, setAvailable] = useState<DiagramTypeMap>(allTypes);

    useEffect(() => {
        // --- Priority 1: build-time env var ---
        const envTypes = __DIAGRAM_TYPES_WHITELIST__;
        if (envTypes) {
            const allowed = new Set(envTypes.split(',').map((s) => s.trim()).filter(Boolean));
            setAvailable(
                Object.fromEntries(
                    Object.entries(allTypes).filter(([key]) => allowed.has(key)),
                ),
            );
            return;
        }

        let cancelled = false;

        const run = async () => {
            // --- Priority 2: runtime config.json diagramTypes array ---
            try {
                const cfg = await fetch('/config.json').then((r) => r.ok ? r.json() : null).catch(() => null);
                if (cfg?.diagramTypes && Array.isArray(cfg.diagramTypes) && cfg.diagramTypes.length > 0) {
                    if (!cancelled) {
                        const allowed = new Set<string>(cfg.diagramTypes);
                        setAvailable(
                            Object.fromEntries(
                                Object.entries(allTypes).filter(([key]) => allowed.has(key)),
                            ),
                        );
                    }
                    return;
                }
            } catch {
                // config.json not available
            }

            // --- Priority 3: live probe ---
            // Only useful for a local/self-hosted server; skip for the public API.
            const isLocalServer = renderUrl && !renderUrl.includes('kroki.io');
            if (!isLocalServer) return;

            const baseUrl = renderUrl.replace(/\/*$/, '');

            // Probe all server-side types in parallel
            const serverTypes = Object.keys(allTypes).filter((key) => !canRenderLocally(key));

            const results = await Promise.allSettled(
                serverTypes.map(async (key) => {
                    const payload = PROBE_PAYLOADS[key];
                    if (!payload) return { key, ok: false };
                    try {
                        const r = await fetch(`${baseUrl}/${key}/svg`, {
                            method: 'POST',
                            body: payload,
                            headers: { 'Content-Type': 'text/plain' },
                            signal: AbortSignal.timeout(5000),
                        });
                        return { key, ok: r.ok };
                    } catch {
                        return { key, ok: false };
                    }
                }),
            );

            if (cancelled) return;

            const working = new Set<string>(
                results
                    .filter((r): r is PromiseFulfilledResult<{ key: string; ok: boolean }> => r.status === 'fulfilled')
                    .filter((r) => r.value.ok)
                    .map((r) => r.value.key),
            );

            setAvailable(
                Object.fromEntries(
                    Object.entries(allTypes).filter(([key]) =>
                        canRenderLocally(key) || working.has(key),
                    ),
                ),
            );
        };

        run();
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [renderUrl]);

    return available;
}

