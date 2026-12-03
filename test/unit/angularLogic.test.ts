import { describe, expect, it } from 'vitest';
import { angularClasses, memberOffset, memberUsages, parseSelector, selectorUsages, templateNameAt } from '../../src/navigation/angularLogic';

const COMPONENT = `import { Component, Input } from '@angular/core';

@Component({
  selector: 'app-user-card, [appUserCard]',
  templateUrl: './user-card.component.html',
  styles: [\`:host { display: block }\`],
})
export class UserCardComponent {
  @Input() user!: User;
  readonly total = signal(0);
  private count = 0;
  get label(): string { return ''; }
  constructor(private readonly service: UserService) {}
  save(): void {}
}

@Pipe({ name: 'initials' })
export class InitialsPipe {
  transform(value: string) {}
}
`;

const at = (html: string, marker: string) => html.indexOf(marker) + 1;

describe('Angular navigation', () => {
  it('reads the components, directives and pipes of a file', () => {
    const [card, pipe] = angularClasses(COMPONENT);
    expect(card).toMatchObject({ kind: 'component', className: 'UserCardComponent', elements: ['app-user-card'], attributes: ['appUserCard'], templateUrl: './user-card.component.html' });
    expect(COMPONENT.slice(card.classOffset, card.classOffset + 17)).toBe('UserCardComponent');
    expect(pipe).toMatchObject({ kind: 'pipe', className: 'InitialsPipe', pipeName: 'initials', elements: [] });
  });

  it('reads selectors', () => {
    expect(parseSelector('button[mat-button], a[mat-button]:not([disabled]), [appX=y]')).toEqual({ elements: ['button', 'a'], attributes: ['mat-button', 'appX'] });
  });

  it('finds the members of a class', () => {
    const [card, pipe] = angularClasses(COMPONENT);
    for (const member of ['user', 'total', 'count', 'label', 'service', 'save']) {
      const offset = memberOffset(COMPONENT, card.classOffset, member);
      expect(offset && COMPONENT.slice(offset, offset + member.length), member).toBe(member);
    }
    expect(memberOffset(COMPONENT, card.classOffset, 'transform')).toBeUndefined();
    expect(memberOffset(COMPONENT, pipe.classOffset, 'transform')).toBeDefined();
  });

  it('knows what a template position names', () => {
    const html = '<app-user-card [user]="current" (selected)="save($event)" appUserCard>{{ total() | initials }} {{ user.name }}</app-user-card>\n@if (count > 0) {<p>x</p>}';
    expect(templateNameAt(html, at(html, 'app-user-card'))).toEqual({ kind: 'element', name: 'app-user-card' });
    expect(templateNameAt(html, html.lastIndexOf('app-user-card') + 2)).toEqual({ kind: 'element', name: 'app-user-card' });
    expect(templateNameAt(html, at(html, 'user]'))).toEqual({ kind: 'attribute', name: 'user', element: 'app-user-card' });
    expect(templateNameAt(html, at(html, 'appUserCard>'))).toEqual({ kind: 'attribute', name: 'appUserCard', element: 'app-user-card' });
    expect(templateNameAt(html, at(html, 'current'))).toEqual({ kind: 'expression', name: 'current' });
    expect(templateNameAt(html, at(html, 'save'))).toEqual({ kind: 'expression', name: 'save' });
    expect(templateNameAt(html, at(html, 'total'))).toEqual({ kind: 'expression', name: 'total' });
    expect(templateNameAt(html, at(html, 'initials'))).toEqual({ kind: 'pipe', name: 'initials' });
    expect(templateNameAt(html, at(html, 'name }}'))).toBeUndefined();
    expect(templateNameAt(html, at(html, 'count'))).toEqual({ kind: 'expression', name: 'count' });
    expect(templateNameAt(html, at(html, 'x</p>'))).toBeUndefined();
  });

  it('finds the uses of a selector, a pipe and a member in a template', () => {
    const html = '<div><app-user-card></app-user-card><span appUserCard [appUserCard]="1"></span>{{ a || b }}{{ name | initials }}<app-user-cards></app-user-cards></div>';
    const [card, pipe] = angularClasses(COMPONENT);
    expect(selectorUsages(html, card).map((o) => html.slice(o, o + 6))).toEqual(['app-us', 'appUse', 'appUse']);
    expect(selectorUsages(html, pipe).map((o) => html.slice(o, o + 8))).toEqual(['initials']);
    const template = '<p [title]="user.name" (click)="save()">{{ user }} user {{ users }}</p>';
    expect(memberUsages(template, 'user').map((o) => template.slice(o - 1, o + 5))).toEqual(['"user.', ' user ']);
  });
});
