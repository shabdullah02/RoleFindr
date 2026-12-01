# Hero physics reference

These are the original tuning values. The active headline currently uses
`REPULSION` 7 for a tighter scatter and omits rotation to keep letterforms
consistent.

| Constant | Value | What it controls and how to tune it |
| --- | ---: | --- |
| `SPRING_K` | 0.09 | Return force; increase it for a snappier return to rest. |
| `DAMPING` | 0.80 | Velocity retention; increase it for wobblier, longer settling. |
| `MASS` | 1.2 | Inertia; increase it for a heavier, lazier response. |
| `CURSOR_RADIUS` | 120 | Cursor influence range; increase it to scatter characters farther away. |
| `REPULSION` | 9 | Cursor push strength; increase it for a stronger scatter. |
| `MAX_ROT` | 14 | Rotation cap in degrees; increase it for more tilt (rotation is currently disabled). |
