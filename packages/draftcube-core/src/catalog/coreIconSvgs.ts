/**
 * Hand-crafted MIT-licensed 2:1 isometric SVG illustrations for all 18 built-in
 * `@draftcube/core` architecture icons.
 *
 * Every icon uses a `120x120` coordinate space aligned to Draftcube's 2:1 isometric
 * grid (`dx = ±2k, dy = ±k`) with zero external fonts or scripts so live canvas
 * rendering and headless SVG/PNG exports match 1-to-1.
 */

const wrapIsoSvg = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">${body}</svg>`;

const BASE_SHADOW = '<polygon points="60,64 106,87 60,110 14,87" fill="#0f172a" opacity="0.16"/>';

/** Raw MIT isometric SVG markup indexed by `CoreIconDefinition['id']`. */
export const CORE_ICON_SVGS: Readonly<Record<string, string>> = {
  // Stacked 3U isometric rack server tower with glowing telemetry LEDs
  'core:server': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,18 98,37 60,56 22,37" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="22,37 60,56 60,104 22,85" fill="#3b82f6" stroke="#1d4ed8" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,56 98,37 98,85 60,104" fill="#1e40af" stroke="#1e3a8a" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Rack blade divider lines on left/front face
      '<line x1="22" y1="53" x2="60" y2="72" stroke="#1e3a8a" stroke-width="1.6"/>' +
      '<line x1="22" y1="69" x2="60" y2="88" stroke="#1e3a8a" stroke-width="1.6"/>' +
      '<line x1="60" y1="72" x2="98" y2="53" stroke="#172554" stroke-width="1.4"/>' +
      '<line x1="60" y1="88" x2="98" y2="69" stroke="#172554" stroke-width="1.4"/>' +
      // Ventilated drive slots on front-left face
      '<polygon points="28,45 48,55 48,59 28,49" fill="#1e3a8a" opacity="0.65"/>' +
      '<polygon points="28,61 48,71 48,75 28,65" fill="#1e3a8a" opacity="0.65"/>' +
      '<polygon points="28,77 48,87 48,91 28,81" fill="#1e3a8a" opacity="0.65"/>' +
      // Status LEDs
      '<circle cx="53" cy="59" r="2.3" fill="#4ade80"/>' +
      '<circle cx="53" cy="75" r="2.3" fill="#38bdf8"/>' +
      '<circle cx="53" cy="91" r="2.3" fill="#4ade80"/>' +
      // Top bevel highlight
      '<polygon points="60,24 88,38 60,52 32,38" fill="#93c5fd" opacity="0.35"/>'
  ),

  // Isometric corrugated shipping / OCI container box
  'core:container': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,26 100,46 60,66 20,46" fill="#38bdf8" stroke="#0369a1" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="20,46 60,66 60,104 20,84" fill="#0ea5e9" stroke="#0369a1" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,66 100,46 100,84 60,104" fill="#0284c7" stroke="#075985" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Corrugated vertical ribs on left & right walls
      '<line x1="30" y1="53" x2="30" y2="87" stroke="#0369a1" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="40" y1="58" x2="40" y2="92" stroke="#0369a1" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="50" y1="63" x2="50" y2="97" stroke="#0369a1" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="70" y1="63" x2="70" y2="97" stroke="#075985" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="80" y1="58" x2="80" y2="92" stroke="#075985" stroke-width="2.2" stroke-linecap="round"/>' +
      '<line x1="90" y1="53" x2="90" y2="87" stroke="#075985" stroke-width="2.2" stroke-linecap="round"/>' +
      // Top container lock ridges
      '<polygon points="60,32 88,46 60,60 32,46" fill="none" stroke="#bae6fd" stroke-width="1.6" stroke-linejoin="round"/>'
  ),

  // Isometric serverless compute wafer with crisp lightning bolt emblem
  'core:function': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,38 102,59 60,80 18,59" fill="#fbbf24" stroke="#b45309" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="18,59 60,80 60,96 18,75" fill="#f59e0b" stroke="#b45309" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,80 102,59 102,75 60,96" fill="#d97706" stroke="#92400e" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Floating glowing lightning bolt above compute wafer
      '<polygon points="66,14 45,46 59,46 53,68 76,36 61,36" fill="#fef08a" stroke="#b45309" stroke-width="1.8" stroke-linejoin="round"/>'
  ),

  // Isometric background worker compute block with precision gear rotor on top
  'core:worker': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,34 98,53 60,72 22,53" fill="#a78bfa" stroke="#5b21b6" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="22,53 60,72 60,102 22,83" fill="#8b5cf6" stroke="#5b21b6" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,72 98,53 98,83 60,102" fill="#6d28d9" stroke="#4c1d95" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Gear rotor projected on top face
      '<ellipse cx="60" cy="48" rx="22" ry="11" fill="#ddd6fe" stroke="#5b21b6" stroke-width="1.6"/>' +
      '<ellipse cx="60" cy="48" rx="10" ry="5" fill="#7c3aed" stroke="#4c1d95" stroke-width="1.5"/>' +
      '<circle cx="42" cy="48" r="3" fill="#ede9fe" stroke="#5b21b6" stroke-width="1.2"/>' +
      '<circle cx="78" cy="48" r="3" fill="#ede9fe" stroke="#5b21b6" stroke-width="1.2"/>' +
      '<circle cx="60" cy="39" r="3" fill="#ede9fe" stroke="#5b21b6" stroke-width="1.2"/>' +
      '<circle cx="60" cy="57" r="3" fill="#ede9fe" stroke="#5b21b6" stroke-width="1.2"/>' +
      // Progress bar on left face
      '<polygon points="30,66 52,77 52,82 30,71" fill="#ede9fe" opacity="0.85"/>'
  ),

  // 3-tier isometric cylindrical database stack
  'core:database': wrapIsoSvg(
    '<ellipse cx="60" cy="96" rx="38" ry="15" fill="#0f172a" opacity="0.16"/>' +
      // Bottom cylinder tier
      '<path d="M26,70 L26,88 A34,14 0 0,0 94,88 L94,70 Z" fill="#047857" stroke="#064e3b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<ellipse cx="60" cy="70" rx="34" ry="14" fill="#10b981" stroke="#065f46" stroke-width="1.6"/>' +
      // Middle cylinder tier
      '<path d="M26,50 L26,68 A34,14 0 0,0 94,68 L94,50 Z" fill="#059669" stroke="#064e3b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<ellipse cx="60" cy="50" rx="34" ry="14" fill="#34d399" stroke="#065f46" stroke-width="1.6"/>' +
      // Top cylinder tier
      '<path d="M26,30 L26,48 A34,14 0 0,0 94,48 L94,30 Z" fill="#10b981" stroke="#065f46" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<ellipse cx="60" cy="30" rx="34" ry="14" fill="#6ee7b7" stroke="#047857" stroke-width="1.8"/>' +
      '<ellipse cx="60" cy="30" rx="22" ry="8.5" fill="#a7f3d0" opacity="0.5"/>'
  ),

  // Isometric high-speed in-memory cache stack (layered crimson RAM chips)
  'core:cache': wrapIsoSvg(
    BASE_SHADOW +
      // Lower memory tier
      '<polygon points="60,54 98,73 60,92 22,73" fill="#f87171" stroke="#991b1b" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="22,73 60,92 60,104 22,85" fill="#ef4444" stroke="#991b1b" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,92 98,73 98,85 60,104" fill="#b91c1c" stroke="#7f1d1d" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Upper memory tier
      '<polygon points="60,28 98,47 60,66 22,47" fill="#fca5a5" stroke="#b91c1c" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="22,47 60,66 60,78 22,59" fill="#ef4444" stroke="#991b1b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,66 98,47 98,59 60,78" fill="#dc2626" stroke="#7f1d1d" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Fast-access spark diamond on top
      '<polygon points="60,36 74,47 60,58 46,47" fill="#fef2f2" stroke="#b91c1c" stroke-width="1.4"/>' +
      '<polygon points="62,40 53,48 60,48 58,54 67,46 60,46" fill="#dc2626"/>'
  ),

  // Isometric message broker queue (3 aligned message blocks in a channel)
  'core:queue': wrapIsoSvg(
    BASE_SHADOW +
      // Channel rail base
      '<polygon points="60,52 104,74 60,96 16,74" fill="#f472b6" stroke="#9d174d" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="16,74 60,96 60,104 16,82" fill="#db2777" stroke="#9d174d" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,96 104,74 104,82 60,104" fill="#be185d" stroke="#831843" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Three queued message slabs sliding along isometric X axis
      '<polygon points="44,30 58,37 44,44 30,37" fill="#fbcfe8" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="30,37 44,44 44,68 30,61" fill="#ec4899" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="44,44 58,37 58,61 44,68" fill="#be185d" stroke="#831843" stroke-width="1.5"/>' +
      '<polygon points="60,38 74,45 60,52 46,45" fill="#fbcfe8" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="46,45 60,52 60,76 46,69" fill="#ec4899" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="60,52 74,45 74,69 60,76" fill="#be185d" stroke="#831843" stroke-width="1.5"/>' +
      '<polygon points="76,46 90,53 76,60 62,53" fill="#fce7f3" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="62,53 76,60 76,84 62,77" fill="#f472b6" stroke="#9d174d" stroke-width="1.5"/>' +
      '<polygon points="76,60 90,53 90,77 76,84" fill="#db2777" stroke="#831843" stroke-width="1.5"/>'
  ),

  // Isometric object storage bucket / stacked teal archive cubes
  'core:storage': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,30 98,49 60,68 22,49" fill="#5eead4" stroke="#0f766e" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="22,49 60,68 60,104 22,85" fill="#14b8a6" stroke="#0f766e" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,68 98,49 98,85 60,104" fill="#0d9488" stroke="#115e59" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Recessed storage lid
      '<polygon points="60,36 86,49 60,62 34,49" fill="#0f766e" opacity="0.45"/>' +
      '<polygon points="60,40 78,49 60,58 42,49" fill="#99f6e4"/>' +
      // Side storage drawer handle lines
      '<line x1="32" y1="68" x2="50" y2="77" stroke="#ccfbf1" stroke-width="2.4" stroke-linecap="round"/>' +
      '<line x1="70" y1="77" x2="88" y2="68" stroke="#99f6e4" stroke-width="2.4" stroke-linecap="round"/>'
  ),

  // Isometric API Gateway portal arch over indigo base
  'core:gateway': wrapIsoSvg(
    BASE_SHADOW +
      // Base platform
      '<polygon points="60,54 100,74 60,94 20,74" fill="#818cf8" stroke="#3730a3" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="20,74 60,94 60,104 20,84" fill="#6366f1" stroke="#3730a3" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,94 100,74 100,84 60,104" fill="#4338ca" stroke="#312e81" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Left & right gateway pillars + top lintel
      '<polygon points="34,36 46,42 46,74 34,68" fill="#6366f1" stroke="#3730a3" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="74,42 86,36 86,68 74,74" fill="#4338ca" stroke="#312e81" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,18 90,33 60,48 30,33" fill="#a5b4fc" stroke="#3730a3" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="30,33 60,48 60,58 30,43" fill="#6366f1" stroke="#3730a3" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,48 90,33 90,43 60,58" fill="#4f46e5" stroke="#312e81" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Glowing portal center
      '<polygon points="60,56 72,62 60,68 48,62" fill="#e0e7ff"/>'
  ),

  // Isometric Load Balancer hub with branching traffic arrows
  'core:load-balancer': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,36 100,56 60,76 20,56" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="20,56 60,76 60,96 20,76" fill="#2563eb" stroke="#1d4ed8" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,76 100,56 100,76 60,96" fill="#1e40af" stroke="#1e3a8a" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Distribution arrow paths on top diamond
      '<line x1="38" y1="56" x2="78" y2="56" stroke="#eff6ff" stroke-width="2.8" stroke-linecap="round"/>' +
      '<line x1="56" y1="56" x2="72" y2="48" stroke="#eff6ff" stroke-width="2.4" stroke-linecap="round"/>' +
      '<line x1="56" y1="56" x2="72" y2="64" stroke="#eff6ff" stroke-width="2.4" stroke-linecap="round"/>' +
      '<circle cx="38" cy="56" r="3.4" fill="#dbeafe" stroke="#1e40af" stroke-width="1.2"/>' +
      '<circle cx="78" cy="56" r="3.2" fill="#ffffff"/>' +
      '<circle cx="72" cy="48" r="3" fill="#ffffff"/>' +
      '<circle cx="72" cy="64" r="3" fill="#ffffff"/>'
  ),

  // Isometric Network / Cloud mesh node floating over a slim sky-blue pad
  'core:network': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,62 98,81 60,100 22,81" fill="#38bdf8" stroke="#0369a1" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="22,81 60,100 60,106 22,87" fill="#0284c7" stroke="#0369a1" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,100 98,81 98,87 60,106" fill="#0369a1" stroke="#075985" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Cloud silhouette above pad
      '<path d="M36,62 C28,62 24,56 26,50 C28,44 34,42 39,43 C42,33 53,27 64,29 C74,31 80,39 80,47 C87,48 92,53 90,59 C89,64 84,66 78,66 L40,66 C38,66 37,64 36,62 Z" fill="#e0f2fe" stroke="#0284c7" stroke-width="2" stroke-linejoin="round"/>' +
      // Mesh nodes inside cloud
      '<line x1="46" y1="54" x2="60" y2="44" stroke="#0284c7" stroke-width="1.8"/>' +
      '<line x1="60" y1="44" x2="74" y2="54" stroke="#0284c7" stroke-width="1.8"/>' +
      '<line x1="46" y1="54" x2="74" y2="54" stroke="#0284c7" stroke-width="1.8"/>' +
      '<circle cx="46" cy="54" r="3.2" fill="#0284c7"/>' +
      '<circle cx="60" cy="44" r="3.2" fill="#0284c7"/>' +
      '<circle cx="74" cy="54" r="3.2" fill="#0284c7"/>'
  ),

  // Isometric brick Firewall wall block
  'core:firewall': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="34,30 86,56 76,61 24,35" fill="#f87171" stroke="#991b1b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="24,35 76,61 76,99 24,73" fill="#dc2626" stroke="#7f1d1d" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="76,61 86,56 86,94 76,99" fill="#991b1b" stroke="#7f1d1d" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Isometric brick mortar lines
      '<line x1="24" y1="48" x2="76" y2="74" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="24" y1="61" x2="76" y2="87" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="42" y1="44" x2="42" y2="57" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="60" y1="53" x2="60" y2="66" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="33" y1="52" x2="33" y2="65" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="51" y1="61" x2="51" y2="74" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="68" y1="70" x2="68" y2="83" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="42" y1="70" x2="42" y2="82" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>' +
      '<line x1="60" y1="79" x2="60" y2="91" stroke="#fecaca" stroke-width="1.5" opacity="0.85"/>'
  ),

  // Isometric Security / Auth Shield hovering over a dark crimson base
  'core:shield': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,64 96,82 60,100 24,82" fill="#f87171" stroke="#7f1d1d" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="24,82 60,100 60,106 24,88" fill="#b91c1c" stroke="#7f1d1d" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,100 96,82 96,88 60,106" fill="#7f1d1d" stroke="#450a0a" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Shield body
      '<path d="M60,18 L86,29 L86,52 C86,68 74,79 60,86 C46,79 34,68 34,52 L34,29 Z" fill="#dc2626" stroke="#7f1d1d" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M60,18 L86,29 L86,52 C86,68 74,79 60,86 Z" fill="#991b1b" opacity="0.45"/>' +
      // Lock keyhole emblem
      '<circle cx="60" cy="48" r="7" fill="#fef2f2"/>' +
      '<polygon points="56,52 64,52 66,66 54,66" fill="#fef2f2"/>'
  ),

  // Isometric User / Actor figurine standing on a slate isometric pad
  'core:user': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,68 94,85 60,102 26,85" fill="#94a3b8" stroke="#334155" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="26,85 60,102 60,108 26,91" fill="#64748b" stroke="#334155" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,102 94,85 94,91 60,108" fill="#475569" stroke="#1e293b" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Torso
      '<path d="M38,83 C38,65 47,56 60,56 C73,56 82,65 82,83 C74,88 46,88 38,83 Z" fill="#475569" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<path d="M60,56 C73,56 82,65 82,83 C74,87 66,87 60,87 Z" fill="#334155" opacity="0.5"/>' +
      // Head
      '<circle cx="60" cy="37" r="14" fill="#cbd5e1" stroke="#334155" stroke-width="1.8"/>' +
      '<path d="M60,23 A14,14 0 0,1 60,51 A10,14 0 0,0 60,23 Z" fill="#94a3b8" opacity="0.55"/>'
  ),

  // Isometric Web App / Laptop display
  'core:browser': wrapIsoSvg(
    BASE_SHADOW +
      // Laptop keyboard base
      '<polygon points="60,56 102,77 60,98 18,77" fill="#64748b" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="18,77 60,98 60,104 18,83" fill="#475569" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,98 102,77 102,83 60,104" fill="#334155" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round"/>' +
      // Upright angled screen panel
      '<polygon points="28,24 88,54 88,82 28,52" fill="#1e293b" stroke="#0f172a" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="32,29 84,55 84,77 32,51" fill="#38bdf8"/>' +
      // Browser top bar + UI blocks inside screen
      '<polygon points="32,29 84,55 84,61 32,35" fill="#0284c7"/>' +
      '<polygon points="37,42 62,54 62,62 37,50" fill="#e0f2fe" opacity="0.9"/>' +
      '<polygon points="66,56 79,63 79,71 66,64" fill="#bae6fd" opacity="0.85"/>'
  ),

  // Isometric Mobile Client smartphone
  'core:mobile': wrapIsoSvg(
    BASE_SHADOW +
      // Phone body in isometric upright slab
      '<polygon points="44,18 78,35 78,94 44,77" fill="#334155" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="78,35 84,32 84,91 78,94" fill="#1e293b" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="44,18 50,15 84,32 78,35" fill="#64748b" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Illuminated mobile screen
      '<polygon points="48,25 74,38 74,84 48,71" fill="#38bdf8"/>' +
      '<polygon points="52,33 70,42 70,54 52,45" fill="#e0f2fe" opacity="0.9"/>' +
      '<polygon points="52,51 70,60 70,66 52,57" fill="#bae6fd" opacity="0.85"/>' +
      '<polygon points="52,63 64,69 64,74 52,68" fill="#bae6fd" opacity="0.7"/>'
  ),

  // Isometric Observability / Metrics telemetry console
  'core:monitoring': wrapIsoSvg(
    BASE_SHADOW +
      // Console base pedestal
      '<polygon points="60,64 98,83 60,102 22,83" fill="#34d399" stroke="#065f46" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="22,83 60,102 60,108 22,89" fill="#059669" stroke="#065f46" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="60,102 98,83 98,89 60,108" fill="#047857" stroke="#064e3b" stroke-width="1.6" stroke-linejoin="round"/>' +
      // Telemetry display panel
      '<polygon points="26,24 90,56 90,88 26,56" fill="#064e3b" stroke="#022c22" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="30,29 86,57 86,82 30,54" fill="#0f172a"/>' +
      // Rising green pulse / metric chart line
      '<polyline points="35,51 45,51 51,42 58,60 66,46 74,58 82,58" fill="none" stroke="#34d399" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="82" cy="58" r="2.8" fill="#6ee7b7"/>'
  ),

  // Crisp architectural 3D isometric cube
  'core:cube': wrapIsoSvg(
    BASE_SHADOW +
      '<polygon points="60,22 100,42 60,62 20,42" fill="#94a3b8" stroke="#334155" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="20,42 60,62 60,102 20,82" fill="#64748b" stroke="#334155" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,62 100,42 100,82 60,102" fill="#475569" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="60,28 88,42 60,56 32,42" fill="#cbd5e1" opacity="0.45"/>'
  )
};

const coreIconDataUrlCache = new Map<string, string>();

/**
 * Returns the raw MIT isometric SVG markup for a built-in core icon ID.
 *
 * @param id - Core icon catalog ID (e.g. `'core:server'`).
 * @returns Raw SVG string, or `undefined` if `id` is not a built-in core icon.
 */
export const getCoreIconSvg = (id: string): string | undefined => {
  return CORE_ICON_SVGS[id];
};

/**
 * Returns a cached UTF-8 `data:image/svg+xml` URL for a built-in MIT core isometric icon.
 *
 * @param id - Core icon catalog ID (e.g. `'core:server'`).
 * @returns Encoded SVG data URL, or `undefined` if `id` is not a built-in core icon.
 */
export const getCoreIconDataUrl = (id: string): string | undefined => {
  const cached = coreIconDataUrlCache.get(id);
  if (cached) {
    return cached;
  }
  const svg = CORE_ICON_SVGS[id];
  if (!svg) {
    return undefined;
  }
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  coreIconDataUrlCache.set(id, encoded);
  return encoded;
};
