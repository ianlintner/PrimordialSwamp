# PS-IDENTITY §4 balance evidence

Simulator: `npm run test -- --run`, gate `test/balance/balance.test.ts` (400 paired runs per cell, seed `ps-fun-balance`).
Before = `05d06d6` (Volcanic Highlands merge); after = this change.

| Species | Biome | Aware before | Aware after | Blind before | Blind after | Δ before | Δ after |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| deinonychus | coastal_wetlands | 149 | 149 | 80 | 80 | 69 | 69 |
| deinonychus | fern_prairies | 212 | 212 | 143 | 143 | 69 | 69 |
| deinonychus | volcanic_highlands | 175 | 175 | 111 | 111 | 64 | 64 |
| ankylosaurus | coastal_wetlands | 238 | 238 | 122 | 122 | 116 | 116 |
| ankylosaurus | fern_prairies | 294 | 294 | 186 | 186 | 108 | 108 |
| ankylosaurus | volcanic_highlands | 279 | 279 | 184 | 184 | 95 | 95 |
| pteranodon | coastal_wetlands | 106 | 106 | 37 | 37 | 69 | 69 |
| pteranodon | fern_prairies | 193 | 193 | 128 | 128 | 65 | 65 |
| pteranodon | volcanic_highlands | 153 | 153 | 91 | 91 | 62 | 62 |
| tyrannosaurus | coastal_wetlands | 202 | 202 | 115 | 115 | 87 | 87 |
| tyrannosaurus | fern_prairies | 263 | 263 | 192 | 192 | 71 | 71 |
| tyrannosaurus | volcanic_highlands | 232 | 232 | 174 | 174 | 58 | 58 |
| spinosaurus | coastal_wetlands | 290 | 290 | 175 | 175 | 115 | 115 |
| spinosaurus | fern_prairies | 275 | 275 | 190 | 190 | 85 | 85 |
| spinosaurus | volcanic_highlands | 265 | 265 | 168 | 168 | 97 | 97 |
| pachycephalosaurus | coastal_wetlands | 103 | 103 | 47 | 47 | 56 | 56 |
| pachycephalosaurus | fern_prairies | 167 | 167 | 86 | 86 | 81 | 81 |
| pachycephalosaurus | volcanic_highlands | 136 | 136 | 71 | 71 | 65 | 65 |
| utahraptor | coastal_wetlands | 175 | 175 | 87 | 87 | 88 | 88 |
| utahraptor | fern_prairies | 224 | 224 | 160 | 160 | 64 | 64 |
| utahraptor | volcanic_highlands | 211 | 211 | 135 | 135 | 76 | 76 |
| carnotaurus | coastal_wetlands | 190 | 190 | 92 | 92 | 98 | 98 |
| carnotaurus | fern_prairies | 271 | 271 | 188 | 188 | 83 | 83 |
| carnotaurus | volcanic_highlands | 252 | 252 | 165 | 165 | 87 | 87 |
| parasaurolophus | coastal_wetlands | 172 | 172 | 43 | 43 | 129 | 129 |
| parasaurolophus | fern_prairies | 225 | 225 | 72 | 72 | 153 | 153 |
| parasaurolophus | volcanic_highlands | 203 | 203 | 60 | 60 | 143 | 143 |
| troodon | coastal_wetlands | 85 | 111 | 34 | 48 | 51 | 63 |
| troodon | fern_prairies | 142 | 169 | 68 | 79 | 74 | 90 |
| troodon | volcanic_highlands | 130 | 147 | 70 | 82 | 60 | 65 |
| baryonyx | coastal_wetlands | 196 | 196 | 88 | 88 | 108 | 108 |
| baryonyx | fern_prairies | 243 | 243 | 145 | 145 | 98 | 98 |
| baryonyx | volcanic_highlands | 226 | 226 | 133 | 133 | 93 | 93 |
| compsognathus | coastal_wetlands | 128 | 128 | 27 | 27 | 101 | 101 |
| compsognathus | fern_prairies | 169 | 169 | 73 | 73 | 96 | 96 |
| compsognathus | volcanic_highlands | 151 | 151 | 64 | 64 | 87 | 87 |

All 36 cells after: 103–294 aware wins (band 100–320), minimum intent advantage 56 (floor 40).