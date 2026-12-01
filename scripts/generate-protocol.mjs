import {compileFromFile} from '../web/node_modules/json-schema-to-typescript/dist/src/index.js';
import {writeFile} from 'node:fs/promises';
const code=await compileFromFile(new URL('../protocol/schema/workspaces.json',import.meta.url).pathname,{bannerComment:'/* Generated from protocol/schema/workspaces.json. Do not edit. */',unreachableDefinitions:true});
await writeFile(new URL('../protocol/gen/models.ts',import.meta.url),code);
