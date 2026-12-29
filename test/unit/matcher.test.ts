import { describe, expect, it } from 'vitest';
import { matchFile, matchName, matchTier, parseQuery, rank } from '../../src/search/matcher';

describe('parseQuery', () => {
  it('extracts line and column', () => {
    expect(parseQuery('UserService.ts:42')).toEqual({ name: 'UserService.ts', line: 42 });
    expect(parseQuery('app.ts:3:7')).toEqual({ name: 'app.ts', line: 3, column: 7 });
  });

  it('splits directory and name', () => {
    expect(parseQuery('app/user/serv')).toEqual({ name: 'serv', path: 'app/user' });
    expect(parseQuery('src\\main\\Order')).toEqual({ name: 'Order', path: 'src/main' });
    expect(parseQuery('/abs')).toEqual({ name: 'abs' });
  });
});

describe('matchName', () => {
  it('matches subsequences case-insensitively', () => {
    expect(matchName('usrsvc', 'UserService')).toBeDefined();
    expect(matchName('xyz', 'UserService')).toBeUndefined();
  });

  it('matches camel humps', () => {
    expect(matchName('USvc', 'UserService')?.positions).toEqual([0, 4, 7, 9]);
    expect(matchName('OC', 'OrderController')).toBeDefined();
    expect(matchName('uc', 'user-card.component.ts')).toBeDefined();
  });

  it('reads a space as a separator: the next letter starts a word', () => {
    expect(matchName('historique component', 'historique.component.ts')?.positions).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(matchName('hist comp', 'historique.component.html')).toBeDefined();
    expect(matchName('user  card', 'user-card.component.ts')).toBeDefined();
    expect(matchName('histo ponent', 'historique.component.ts')).toBeUndefined();
    expect(matchFile(parseQuery('historique component'), 'historique.component.ts', 'src/app')).toBeDefined();
  });

  it('requires upper-case pattern letters on word starts', () => {
    expect(matchName('uS', 'userservice')).toBeUndefined();
    expect(matchName('uS', 'userService')).toBeDefined();
  });

  it('ranks exact > prefix > camel humps > scattered', () => {
    const score = (c: string) => matchName('order', c)?.score ?? -Infinity;
    expect(score('order')).toBeGreaterThan(score('OrderController'));
    expect(score('OrderController')).toBeGreaterThan(score('PurchaseOrder'));
    expect(score('PurchaseOrder')).toBeGreaterThan(score('ObjectRenderer'));
  });

  it('prefers shorter names on otherwise equal matches', () => {
    expect(matchName('user', 'UserService')!.score).toBeGreaterThan(matchName('user', 'UserServiceImpl')!.score);
  });

  it('accepts an empty pattern', () => {
    expect(matchName('', 'anything')).toEqual({ score: 0, positions: [] });
  });
});

describe('matchFile', () => {
  it('matches the name and directory fragments in order', () => {
    const query = parseQuery('app/user/serv');
    expect(matchFile(query, 'user.service.ts', 'src/app/user')).toBeDefined();
    expect(matchFile(query, 'user.service.ts', 'src/user/app')).toBeUndefined();
    expect(matchFile(query, 'order.ts', 'src/app/user')).toBeUndefined();
  });
});

describe('matchFile with words naming directories', () => {
  const props = 'application.properties';

  it('finds the file under the named directory, words in any order', () => {
    expect(matchFile(parseQuery('bridge application.properties'), props, 'bridge/src/main/resources')).toBeDefined();
    expect(matchFile(parseQuery('application.properties Bridge'), props, 'bridge/src/main/resources')).toBeDefined();
    expect(matchFile(parseQuery('bridge application.properties'), props, 'gateway/src/main/resources')).toBeUndefined();
    expect(matchFile(parseQuery('bridge resources app'), props, 'bridge/src/main/resources')).toBeDefined();
  });

  it('needs at least one word in the name', () => {
    expect(matchFile(parseQuery('bridge resources'), props, 'bridge/src/main/resources')).toBeUndefined();
  });

  it('ranks names matching all the words first, then whole directory names', () => {
    const userService = matchFile(parseQuery('user service'), 'user.service.ts', 'src/app')!;
    const userInService = matchFile(parseQuery('user service'), 'user.ts', 'src/service')!;
    expect(userService.score).toBeGreaterThan(userInService.score);
    const whole = matchFile(parseQuery('bridge application.properties'), props, 'bridge/src')!;
    const inside = matchFile(parseQuery('bridge application.properties'), props, 'old-bridge-copy/src')!;
    expect(whole.score).toBeGreaterThan(inside.score);
  });
});

describe('matchTier', () => {
  const tier = (typed: string, name: string, dir = 'src') => matchTier(matchFile(parseQuery(typed), name, dir)!, name);

  it('tells initials and whole words from letters inside words', () => {
    expect(tier('UDC', 'UserDetailController.java')).toBe(0);
    expect(tier('userdet', 'UserDetailController.java')).toBe(0);
    expect(tier('DC', 'UserDetailController.java')).toBe(1);
    expect(tier('controller', 'UserDetailController.java')).toBe(1);
    expect(tier('UDC', 'audit-documents.component.html')).toBe(2);
    expect(tier('usrsvc', 'UserService.java')).toBe(2);
  });

  it('puts words found only in the directory last', () => {
    expect(tier('user service', 'user.service.ts')).toBe(0);
    expect(tier('user service', 'user.ts', 'src/service')).toBe(2);
  });
});

describe('rank', () => {
  it('drops non-matches, sorts by score and applies the limit', () => {
    const names = ['PurchaseOrder', 'Order', 'Unrelated', 'OrderController'];
    const ranked = rank(names, (n) => matchName('order', n)?.score, (n) => n);
    expect(ranked).toEqual(['Order', 'OrderController', 'PurchaseOrder']);
    expect(rank(names, (n) => matchName('order', n)?.score, (n) => n, 1)).toEqual(['Order']);
  });
});
