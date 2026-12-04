'use strict';

const fs = require('node:fs');
const file = process.argv[2];
const source = fs.readFileSync(file, 'utf8');
const marker = '        // We got a touchend before the timer triggered,';
if (source.split(marker).length !== 2) throw Error('Expected the noVNC touch-end handler');
const guard = '        if (!this._tracked.some(t => t.id === id)) return;\n';
fs.writeFileSync(file, source.includes(guard + marker) ? source : source.replace(marker, guard + marker));
