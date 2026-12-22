import { describe, expect, it } from 'vitest';
import { collectionsOf, createdFiles, mainFile, optionsOf, parseCollection } from '../../src/angular/schematicLogic';

describe('Angular schematics', () => {
  it('lists the common ones first and leaves out the hidden ones', () => {
    const schematics = { 'ng-new': { hidden: true }, application: {}, service: { description: 'Create a service.' }, 'ng-add': {}, component: {}, config: {} };
    expect(parseCollection('@schematics/angular', { schematics }).map((s) => s.id)).toEqual(['component', 'service', 'application', 'config']);
    expect(parseCollection('@ngrx/schematics', { schematics: { feature: {} } })[0].id).toBe('@ngrx/schematics:feature');
  });

  it('reads the collections of angular.json', () => {
    expect(collectionsOf({})).toEqual(['@schematics/angular']);
    expect(collectionsOf({ cli: { schematicCollections: ['@ngrx/schematics', '@schematics/angular'] } })).toEqual(['@ngrx/schematics', '@schematics/angular']);
  });

  it('shows the options as they are typed', () => {
    const properties = {
      name: { type: 'string' },
      path: { type: 'string', visible: false },
      inlineStyle: { type: 'boolean', default: false },
      standalone: { type: 'boolean', default: true },
      style: { type: 'string' },
      old: { type: 'boolean', 'x-deprecated': true },
    };
    expect(optionsOf({ properties })).toEqual(['--inline-style', '--no-standalone', '--style=']);
  });

  it('opens the class among the created files', () => {
    const output = 'CREATE src/app/a/a.component.css (0 bytes)\nCREATE src/app/a/a.component.spec.ts (607 bytes)\r\nCREATE src/app/a/a.component.ts (245 bytes)\nUPDATE src/app/app.module.ts (300 bytes)\n';
    expect(createdFiles(output)).toHaveLength(3);
    expect(mainFile(createdFiles(output))).toBe('src/app/a/a.component.ts');
    expect(mainFile(createdFiles('Nothing to be done.\n'))).toBeUndefined();
  });
});
