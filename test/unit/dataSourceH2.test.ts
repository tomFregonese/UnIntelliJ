import { describe, expect, it } from 'vitest';
import { H2, h2QueryFor } from '../../src/database/dialect';
import { compareVersions, downloadVersion, h2FileFormat, h2JarVersion, opensFormat } from '../../src/database/h2DriverLogic';
import { describeSource, h2DatabaseName, newDataSource, normalizeSource, validateDataSource, withDriver } from '../../src/database/dataSourceLogic';

describe('H2 data sources', () => {
  it('names the database after the URL', () => {
    expect(h2DatabaseName('jdbc:h2:~/test')).toBe('test');
    expect(h2DatabaseName('jdbc:h2:file:./data/shop;AUTO_SERVER=TRUE')).toBe('shop');
    expect(h2DatabaseName('jdbc:h2:tcp://localhost:9092/~/shop')).toBe('shop');
    expect(h2DatabaseName('jdbc:h2:file:C:\\data\\shop.mv.db')).toBe('shop');
    expect(h2DatabaseName('jdbc:h2:mem:orders;DB_CLOSE_DELAY=-1')).toBe('orders');
  });

  it('creates and validates H2 sources, and switches drivers back and forth', () => {
    const h2 = newDataSource('a', [], 'h2');
    expect(h2).toMatchObject({ driver: 'h2', url: 'jdbc:h2:~/test', user: 'sa', database: 'test', name: 'test' });
    expect(validateDataSource(h2)).toEqual([]);
    expect(validateDataSource({ ...h2, url: 'jdbc:postgresql://x' })).toEqual(['The URL must start with jdbc:h2:']);
    expect(describeSource(h2)).toBe('jdbc:h2:~/test');
    const pg = withDriver(h2, 'postgresql');
    expect(pg.driver).toBeUndefined();
    expect(pg).toMatchObject({ user: 'postgres', database: 'postgres' });
    expect(normalizeSource({ ...h2, url: 'jdbc:h2:~/other', database: 'test' }).database).toBe('other');
  });
});

describe('H2 driver choice', () => {
  it('reads the format of a database file', () => {
    expect(h2FileFormat('H:2,block:3,blockSize:1000,chunk:2,clean:1,created:1a29c4befcb,format:1,version:2,fletcher:b03ea26a\n')).toBe(1);
    expect(h2FileFormat('H2encrypt\n')).toBeUndefined();
    expect(h2FileFormat('')).toBeUndefined();
  });

  it('takes a driver that opens the format, and downloads one that does', () => {
    const versions = ['2.3.232', '2.2.224', '2.1.214', '2.0.206', '1.4.200', '1.4.197'];
    const usable = (format?: number) => versions.filter((v) => opensFormat(v, format));
    expect(usable(1)).toEqual(['1.4.200', '1.4.197']);
    expect(usable(2)).toEqual(['2.1.214', '2.0.206']);
    expect(usable(3)).toEqual(['2.3.232', '2.2.224']);
    expect(usable()).toEqual(versions);
    expect([1, 2, 3, undefined].map((format) => opensFormat(downloadVersion(format), format))).toEqual([true, true, true, true]);
  });

  it('asks H2 1.x with its own catalog queries, and leaves the rest alone', () => {
    expect(h2QueryFor('1.4.200', H2.tablesSql(true))).toContain(`= 'VIEW'`);
    expect(h2QueryFor('1.4.200', H2.tablesSql(false))).toContain(`= 'TABLE'`);
    expect(h2QueryFor('1.4.200', H2.keysSql)).toContain('INFORMATION_SCHEMA.CONSTRAINTS');
    expect(h2QueryFor('1.4.200', 'SELECT 1')).toBe('SELECT 1');
    expect(h2QueryFor('2.1.214', H2.keysSql)).toBe(H2.keysSql);
  });

  it('orders jar versions numerically', () => {
    const jars = ['/m2/h2-1.4.200.jar', '/m2/h2-2.3.232.jar', '/m2/h2-2.1.214.jar'];
    expect(jars.sort((a, b) => compareVersions(h2JarVersion(b), h2JarVersion(a)))).toEqual(['/m2/h2-2.3.232.jar', '/m2/h2-2.1.214.jar', '/m2/h2-1.4.200.jar']);
  });
});
