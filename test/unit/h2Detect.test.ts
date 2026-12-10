import { describe, expect, it } from 'vitest';
import { connectionUrl, h2FilePath, h2UrlsInConfig, h2UrlSettings, isMemoryUrl, sharedFileUrl } from '../../src/database/h2DetectLogic';

describe('H2 detection', () => {
  it('reads the URL and user of Spring properties, YAML and persistence.xml', () => {
    expect(h2UrlsInConfig('spring.datasource.url=jdbc:h2:mem:testdb\nspring.datasource.username=sa\nspring.h2.console.enabled=true')).toEqual([{ url: 'jdbc:h2:mem:testdb', user: 'sa' }]);
    expect(h2UrlsInConfig('spring.datasource.url=jdbc\\:h2\\:file\\:./data/app;AUTO_SERVER\\=TRUE')).toEqual([{ url: 'jdbc:h2:file:./data/app;AUTO_SERVER=TRUE', user: undefined }]);
    expect(h2UrlsInConfig('spring:\n  datasource:\n    url: "jdbc:h2:~/shop;MODE=PostgreSQL"\n    username: admin\n')).toEqual([{ url: 'jdbc:h2:~/shop;MODE=PostgreSQL', user: 'admin' }]);
    expect(h2UrlsInConfig('<property name="jakarta.persistence.jdbc.url" value="jdbc:h2:tcp://localhost/~/db"/>\n<property name="jakarta.persistence.jdbc.user" value="app"/>')).toEqual([
      { url: 'jdbc:h2:tcp://localhost/~/db', user: 'app' },
    ]);
    expect(h2UrlsInConfig('spring.datasource.url=jdbc:postgresql://db/app\nspring.datasource.username=${DB_USER}')).toEqual([]);
    expect(h2UrlsInConfig('url: jdbc:h2:mem:a\nusername: ${DB_USER:sa}')).toEqual([{ url: 'jdbc:h2:mem:a', user: undefined }]);
  });

  it('resolves file paths from the application directory', () => {
    expect(h2FilePath('jdbc:h2:file:./data/app;AUTO_SERVER=TRUE', '/work/api', '/home/me')).toBe('/work/api/data/app');
    expect(h2FilePath('jdbc:h2:./db', '/work/api/', '/home/me')).toBe('/work/api/db');
    expect(h2FilePath('jdbc:h2:~/shop', '/work', '/home/me')).toBe('/home/me/shop');
    expect(h2FilePath('jdbc:h2:file:C:/data/db', '/work', '/home/me')).toBe('C:/data/db');
    expect(h2FilePath('jdbc:h2:/abs/db', '/work', '/home/me')).toBe('/abs/db');
    expect(h2FilePath('jdbc:h2:mem:x', '/work', '/home/me')).toBeUndefined();
    expect(h2FilePath('jdbc:h2:tcp://localhost/~/x', '/work', '/home/me')).toBeUndefined();
    expect(h2FilePath('jdbc:h2:zip:~/db.zip!/db', '/work', '/home/me')).toBeUndefined();
  });

  it('opens files shared with the running application, and never creates a database by mistake', () => {
    expect(sharedFileUrl('/work/api/data/app', h2UrlSettings('jdbc:h2:./data/app;MODE=PostgreSQL;AUTO_SERVER=FALSE'))).toBe('jdbc:h2:file:/work/api/data/app;MODE=PostgreSQL;AUTO_SERVER=TRUE');
    expect(sharedFileUrl('C:\\data\\db')).toBe('jdbc:h2:file:C:/data/db;AUTO_SERVER=TRUE');
    expect(connectionUrl('jdbc:h2:~/test')).toBe('jdbc:h2:~/test;IFEXISTS=TRUE');
    expect(connectionUrl('jdbc:h2:~/test;')).toBe('jdbc:h2:~/test;IFEXISTS=TRUE');
    expect(connectionUrl('jdbc:h2:~/test;ifexists=false')).toBe('jdbc:h2:~/test;ifexists=false');
    expect(connectionUrl('jdbc:h2:mem:x')).toBe('jdbc:h2:mem:x');
    expect(isMemoryUrl('JDBC:H2:MEM:x')).toBe(true);
  });
});
