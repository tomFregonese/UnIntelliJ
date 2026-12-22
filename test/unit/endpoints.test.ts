import { describe, expect, it } from 'vitest';
import { Endpoint, endpoints, matchEndpoint } from '../../src/spring/endpointsLogic';

const short = (list: Endpoint[]) => list.map((e) => `${e.methods.join('|')} ${e.path} ${e.className}.${e.method}:${e.line}:${e.character}`);

describe('Spring endpoints', () => {
  it('joins the paths of the class and of the method', () => {
    const java = `package a;
@RestController
@RequestMapping("/api/users")
public class UserController {
    static final String ID = "/{id}";
    // @GetMapping("/old")
    @GetMapping
    public List<User> all(@RequestParam(defaultValue = "0") int page) { return service.find(page); }

    @GetMapping(value = ID + "/orders", produces = "application/json")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Map<String, Order>> orders(@PathVariable long id) { return null; }

    @RequestMapping(path = {"/search", "/find/"}, method = {RequestMethod.GET, RequestMethod.POST})
    List<User> search() { return null; }

    @DeleteMapping(Routes.DELETE)
    void delete() {}

    void helper() {}
}
`;
    expect(short(endpoints(java))).toEqual([
      'GET /api/users UserController.all:7:22',
      'GET /api/users/{id}/orders UserController.orders:11:46',
      'GET|POST /api/users/search UserController.search:14:15',
      'GET|POST /api/users/find UserController.search:14:15',
      'DELETE /api/users/<DELETE> UserController.delete:17:9',
    ]);
  });

  it('reads interfaces, nested classes and classes without a path', () => {
    const java = `interface Api { @PostMapping("a") String post(); }
class B { @RequestMapping("/any") void any() {}
  @RequestMapping("/in") static class C { @PutMapping("x") void x() {} }
  @PatchMapping("/y") void y() {} }`;
    expect(short(endpoints(java)).map((e) => e.replace(/:.*/, ''))).toEqual(['POST /a Api.post', ' /any B.any', 'PUT /in/x C.x', 'PATCH /y B.y']);
  });

  it('reads Kotlin', () => {
    const kotlin = `const val BASE = "/v1"
@RestController
@RequestMapping(BASE)
class ItemController(@Value("x") private val service: ItemService) {
    @GetMapping("/items", "/things")
    fun items() = service.all()
    @PostMapping(value = ["/items"])
    suspend fun add(@RequestBody item: Item): Item = service.add(item)
}`;
    expect(short(endpoints(kotlin)).map((e) => e.replace(/:.*/, ''))).toEqual(['GET /v1/items ItemController.items', 'GET /v1/things ItemController.items', 'POST /v1/items ItemController.add']);
  });

  it('finds an endpoint from a real URL, a part of it, its method or its class', () => {
    const endpoint: Endpoint = { methods: ['GET'], path: '/api/users/{id}/orders', className: 'UserController', method: 'orders', line: 0, character: 0 };
    for (const query of ['', '/api/users', 'users', 'GET users', 'https://localhost:8080/api/users/42/orders?page=1', 'localhost/api/users/42', 'localhost:8080/api/users', '/users/42', 'users/42/ord', 'usercontroller', 'UserController#orders']) {
      expect(matchEndpoint(query, endpoint), query).toBeDefined();
    }
    for (const query of ['POST users', '/api/orders', '42/43', 'users/42/items', 'item']) {
      expect(matchEndpoint(query, endpoint), query).toBeUndefined();
    }
    expect(matchEndpoint('/api/users/42/orders', endpoint)!).toBeGreaterThan(matchEndpoint('users/42', endpoint)!);
  });
});
