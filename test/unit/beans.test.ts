import { describe, expect, it } from 'vitest';
import { BeanGraph, javaFile } from '../../src/spring/beansLogic';

const graph = (files: Record<string, string>) => new BeanGraph(new Map(Object.entries(files).map(([name, source]) => [name, javaFile(source)])));
/** `name:line -> file.name …` of each link that has targets. */
const links = (g: BeanGraph, file: string) => (g.links.get(file) ?? []).filter((l) => l.targets.length > 0).map((l) => `${l.name}:${l.line} -> ${l.targets.map((x) => `${x.file}.${x.name}`).join(' ')}`);

const service = 'package a.api;\npublic interface OrderService {}';
const impl = 'package a.impl;\nimport a.api.OrderService;\n@Service\npublic class OrderServiceImpl extends Base<Order> implements OrderService {}';

describe('Spring beans', () => {
  it('links an implementation to the fields, constructors and setters asking for its interface', () => {
    const g = graph({
      api: service,
      impl,
      field: 'package a.web;\nimport a.api.OrderService;\n@RestController\nclass C {\n  @Autowired\n  private OrderService orders;\n  @Value("${x}") private String x;\n}',
      constructor: 'package a.web;\nimport a.api.*;\n@Component\nclass D {\n  private final OrderService orders;\n  D(final OrderService orders, @Value("${n}") int n) { this.orders = orders; }\n}',
      setter: 'package a.web;\nimport a.api.OrderService;\nclass E {\n  @Autowired\n  public void setOrders(OrderService service) {}\n  void other(OrderService no) {}\n}',
    });
    expect(links(g, 'impl')).toEqual(['OrderServiceImpl:3 -> field.orders constructor.orders setter.service']);
    expect(links(g, 'field')).toEqual(['orders:5 -> impl.OrderServiceImpl']);
    expect(links(g, 'constructor')).toEqual(['orders:5 -> impl.OrderServiceImpl']);
    expect(links(g, 'setter')).toEqual(['service:4 -> impl.OrderServiceImpl']);
  });

  it('reads the constructors written by Lombok', () => {
    const source = (annotation: string) => `package a.api;\n@Service\n${annotation}(onConstructor_ = @Autowired)\nclass L {\n  private static final Logger LOG = LoggerFactory.getLogger(L.class);\n  private final OrderService orders;\n  private final int[] sizes = { 1, 2 };\n  @NonNull private OrderService needed;\n  private OrderService later;\n}`;
    expect(links(graph({ api: service, impl, l: source('@RequiredArgsConstructor') }), 'l')).toEqual(['orders:5 -> impl.OrderServiceImpl', 'needed:7 -> impl.OrderServiceImpl']);
    expect(links(graph({ api: service, impl, l: source('@AllArgsConstructor') }), 'l')).toHaveLength(3);
    expect(links(graph({ api: service, impl, l: source('@ToString') }), 'l')).toEqual([]);
  });

  it('uses the marked constructor when there are several, and none without a mark', () => {
    const two = (mark: string) => `package a.api;\n@Service\nclass T {\n  T() {}\n  ${mark} T(OrderService orders) {}\n}`;
    expect(links(graph({ api: service, impl, t: two('@Autowired') }), 't')).toEqual(['orders:4 -> impl.OrderServiceImpl']);
    expect(links(graph({ api: service, impl, t: two('') }), 't')).toEqual([]);
  });

  it('reads @Bean methods, their parameters, and Spring Data repositories', () => {
    const g = graph({
      config: 'package a;\nimport java.time.Clock;\n@Configuration\nclass Config {\n  @Bean\n  Clock clock() { return Clock.systemUTC(); }\n  @Bean(name = "slow", destroyMethod = "stop")\n  static Runner<String> runner(Clock clock, OrderRepository orders) throws Exception { return null; }\n}',
      repository: 'package a;\npublic interface OrderRepository extends JpaRepository<Order, Long> {}',
      base: 'package a;\n@NoRepositoryBean\ninterface BaseRepository<T> extends JpaRepository<T, Long> {}',
    });
    expect(links(g, 'config')).toEqual(['clock:5 -> config.clock', 'clock:7 -> config.clock', 'orders:7 -> repository.OrderRepository']);
    expect(g.links.get('base')).toBeUndefined();
  });

  it('chooses like Spring between several beans', () => {
    const rule = (name: string, annotations = '') => `package a;\n@Component ${annotations}\nclass ${name} implements Rule {}`;
    const user = (field: string) => `package a;\nclass U {\n  @Autowired ${field};\n}`;
    const files = { r1: rule('FirstRule'), r2: rule('SecondRule'), r3: rule('Third', '@Qualifier("x")') };
    const all = 'r1.FirstRule r2.SecondRule r3.Third';
    expect(links(graph({ ...files, u: user('Rule any') }), 'u')).toEqual([`any:2 -> ${all}`]);
    expect(links(graph({ ...files, u: user('Rule secondRule') }), 'u')).toEqual(['secondRule:2 -> r2.SecondRule']);
    expect(links(graph({ ...files, u: user('@Qualifier("firstRule") Rule any') }), 'u')).toEqual(['any:2 -> r1.FirstRule']);
    expect(links(graph({ ...files, u: user('Map<String, List<Rule>> secondRule') }), 'u')).toEqual([`secondRule:2 -> ${all}`]);
    expect(links(graph({ ...files, u: user('Optional<Rule> secondRule') }), 'u')).toEqual(['secondRule:2 -> r2.SecondRule']);
    expect(links(graph({ ...files, r2: rule('SecondRule', '@Primary'), u: user('Rule any') }), 'u')).toEqual(['any:2 -> r2.SecondRule']);
  });

  it('honors a qualifier written on the bean', () => {
    const g = graph({ r: 'package a;\n@Component\n@Qualifier("fast")\nclass Quick implements Rule {}', o: 'package a;\n@Component\nclass Other implements Rule {}', u: 'package a;\nclass U {\n  @Autowired @Qualifier("fast") Rule any;\n}' });
    expect(links(g, 'u')).toEqual(['any:2 -> r.Quick']);
  });

  it('asks for the parents it does not know, and follows them', () => {
    const parts = { bean: 'package a;\n@Service\nclass Impl extends AbstractImpl {}', user: 'package a;\nclass U {\n  @Inject Api api;\n}' };
    expect([...graph(parts).missing()]).toEqual(['AbstractImpl']);
    expect(links(graph({ ...parts, parent: 'package a;\nabstract class AbstractImpl implements Api {}' }), 'user')).toEqual(['api:2 -> bean.Impl']);
  });

  it('tells apart two types of the same name, and the beans of the tests', () => {
    const mapper = (pkg: string) => `package ${pkg};\n@Mapper(componentModel = "spring")\npublic interface UserMapper {}`;
    const g = graph({ m1: mapper('a.one'), m2: mapper('a.two'), '/p/src/test/java/Fake.java': 'package a.one;\n@Component\nclass Fake implements UserMapper {}', u: 'package a.web;\nimport a.one.UserMapper;\nclass U {\n  @Autowired UserMapper mapper;\n}' });
    expect(links(g, 'u')).toEqual(['mapper:3 -> m1.UserMapper']);
  });

  it('is not lost by records, enums, nested classes, text blocks and generic methods', () => {
    const g = graph({
      api: service,
      impl,
      x: 'package a.api;\n@Configuration\npublic class X {\n  enum Kind { A(1) { void f() {} }, B(2); Kind(int i) {} }\n  static { System.out.println("}"); }\n  String s = """\n    } @Autowired OrderService no;\n    """;\n  public <T extends Comparable<T>> List<T> sort(List<T> in) { return in; }\n  @Component\n  record Inner(OrderService orders) {}\n  @Component static class Deep { Deep(OrderService deep) {} }\n}',
    });
    expect(links(g, 'x')).toEqual(['orders:10 -> impl.OrderServiceImpl', 'deep:11 -> impl.OrderServiceImpl']);
  });
});
