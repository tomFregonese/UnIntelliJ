import { describe, expect, it } from 'vitest';
import { extractSymbols } from '../../src/indexing/extract';
import { tokenize } from '../../src/indexing/lexer';
import { languageOf, SK } from '../../src/indexing/symbols';

const KIND_NAMES = Object.fromEntries(Object.entries(SK).map(([name, kind]) => [kind, name]));

/** `Kind name [container] line` per declaration (1-based lines). */
function decls(fileName: string, text: string): string[] {
  return (extractSymbols(fileName, text) ?? []).map((s) => `${KIND_NAMES[s.kind]} ${s.name}${s.container ? ` [${s.container}]` : ''} ${s.line + 1}`);
}

describe('lexer', () => {
  it('skips strings, comments and interpolations', () => {
    const texts = tokenize('a /* } */ "x}" `t ${ {b: "}"} } u` // }\n c', 'ts').map((t) => t.t);
    expect(texts).toEqual(['a', '""', '""', 'c']);
  });

  it('marks tokens after a line break and keeps UTF-16 columns', () => {
    const tokens = tokenize('é x\n  y', 'ts');
    expect(tokens.map((t) => [t.t, t.line, t.col, t.nl])).toEqual([
      ['é', 0, 0, true],
      ['x', 0, 2, false],
      ['y', 1, 2, true],
    ]);
  });

  it('tells regular expressions from divisions (JavaScript)', () => {
    expect(tokenize('x = a / b / c; y = /}/g', 'ts').map((t) => t.t)).toEqual(['x', '=', 'a', '/', 'b', '/', 'c', ';', 'y', '=', '/re/']);
  });

  it('reads C# verbatim, interpolated and raw strings', () => {
    expect(tokenize('a(@"""q"" }", $"{d["k"]} }}", """ " } """) b', 'csharp').map((t) => t.t)).toEqual(['a', '(', '""', ',', '""', ',', '""', ')', 'b']);
  });

  it('reads Kotlin and Swift templates with quotes inside', () => {
    expect(tokenize('a "${m["k"]} }" b', 'kotlin').map((t) => t.t)).toEqual(['a', '""', 'b']);
    expect(tokenize('a "\\(m["k"]) }" b', 'swift').map((t) => t.t)).toEqual(['a', '""', 'b']);
  });

  it('stops a broken one-line string at the end of its line', () => {
    expect(tokenize("a = 'oops\nb", 'ts').map((t) => t.t)).toEqual(['a', '=', '""', 'b']);
  });
});

describe('Java', () => {
  it('lists types, members and enum constants with containers', () => {
    const text = `package com.acme.shop;

import java.util.List;

@Service
public final class OrderService<T extends Comparable<T>> implements Api {
  private static final int MAX = 3, MIN = 1;
  private final Map<String, List<T>> byId = new HashMap<>();
  @Autowired private Repo repo;

  public OrderService(Repo repo) { this.repo = repo; }

  @Override
  public <R> List<R> find(String id) throws IOException {
    Runnable r = () -> { int local = 1; };
    return List.of();
  }

  static { init(); }

  enum Status { NEW("n") { void x() {} }, PAID, @Deprecated OLD; String label() { return ""; } }

  record Line(String sku, int qty) {}

  @interface Audited { String value() default ""; }

  public non-sealed interface Api { int VERSION = 1; void call(); }
}`;
    expect(decls('OrderService.java', text)).toEqual([
      'Class OrderService [com.acme.shop] 6',
      'Constant MAX [OrderService] 7',
      'Constant MIN [OrderService] 7',
      'Field byId [OrderService] 8',
      'Field repo [OrderService] 9',
      'Method find [OrderService] 14',
      'Enum Status [OrderService] 21',
      'EnumMember NEW [OrderService.Status] 21',
      'EnumMember PAID [OrderService.Status] 21',
      'EnumMember OLD [OrderService.Status] 21',
      'Method label [OrderService.Status] 21',
      'Class Line [OrderService] 23',
      'Field sku [OrderService.Line] 23',
      'Field qty [OrderService.Line] 23',
      'Interface Audited [OrderService] 25',
      'Method value [OrderService.Audited] 25',
      'Interface Api [OrderService] 27',
      'Constant VERSION [OrderService.Api] 27',
      'Method call [OrderService.Api] 27',
    ]);
  });

  it('gives the name position', () => {
    const [symbol] = extractSymbols('A.java', 'class A {\n  void run() {}\n}')!.slice(1);
    expect(symbol).toEqual({ name: 'run', kind: SK.Method, line: 1, character: 7, container: 'A' });
  });
});

describe('TypeScript', () => {
  it('lists Angular components, members and top-level declarations', () => {
    const text = `import { Component } from '@angular/core';

@Component({
  selector: 'app-user',
  template: \`<p>{{ name }}</p>\`,
})
export class UserComponent<T = { id: string }> implements OnInit {
  @Input() name: string;
  @Output() changed = new EventEmitter<string>();
  private readonly http = inject(HttpClient)
  count?: number
  #secret = 1;
  static readonly: boolean;

  constructor(private store: Store) {}

  get label(): string { return this.name; }
  set label(v: string) {}

  async load(): Promise<{ ok: boolean }> {
    if (this.count) { return { ok: true }; }
  }

  onClick = (e: Event) => {
    console.log(e);
  }
}

export interface User { id: string; greet(): void }
export type Id = string | number;
export const enum Color { Red, Green = 2 }
export function helper(x: number) { return x / 2; }
export const routes: Routes = [{ path: '', component: UserComponent }];
const handler = async (e) => {};
let counter = 0;
namespace Outer.Inner { export class Deep {} }
declare module 'lib' { export function libFn(): void; }`;
    expect(decls('user.component.ts', text)).toEqual([
      'Class UserComponent 7',
      'Property name [UserComponent] 8',
      'Property changed [UserComponent] 9',
      'Property http [UserComponent] 10',
      'Property count [UserComponent] 11',
      'Property #secret [UserComponent] 12',
      'Property readonly [UserComponent] 13',
      'Property label [UserComponent] 17',
      'Method load [UserComponent] 20',
      'Property onClick [UserComponent] 24',
      'Interface User 29',
      'Property id [User] 29',
      'Method greet [User] 29',
      'Interface Id 30',
      'Enum Color 31',
      'EnumMember Red [Color] 31',
      'EnumMember Green [Color] 31',
      'Function helper 32',
      'Constant routes 33',
      'Function handler 34',
      'Variable counter 35',
      'Namespace Outer.Inner 36',
      'Class Deep [Outer.Inner] 36',
      'Function libFn 37',
    ]);
  });

  it('ignores code at the top level of scripts and tests', () => {
    const text = `describe('x', () => {
  it('works', () => { class Local {} });
});
if (ready) { function inner() {} }
module.exports = { a: 1 };`;
    expect(decls('x.spec.js', text)).toEqual([]);
  });
});

describe('C#', () => {
  it('lists namespaces, properties, events and tuple-returning methods', () => {
    const text = `using System;
namespace Shop.Orders;

[ApiController]
public sealed partial class OrdersController : ControllerBase
{
    private const string Route = "api/{id}";
    private readonly IOrders _orders, _backup;
    public int Count { get; private set; } = 0;
    public string Name => _name;
    public event EventHandler Changed;
    public List<(int A, string B)> Pairs { get; } = [];

    public OrdersController(IOrders orders) : base() { _orders = orders; }

    [HttpGet("{id}")]
    public async Task<IActionResult> Get(int id) => Ok(await _orders.Find(id));

    private static (string First, string Last) Split(string name) { return (name, @"""x"""); }

    public T Convert<T>(object o) where T : class { return (T)o; }

    public int this[int i] => i;

    public enum Status { Draft = 1, [Obsolete] Sent }

    public record Line(string Sku);
    public record struct Point(int X, int Y);
    interface IHidden { void Run(); }
}`;
    expect(decls('OrdersController.cs', text)).toEqual([
      'Class OrdersController [Shop.Orders] 5',
      'Constant Route [OrdersController] 7',
      'Field _orders [OrdersController] 8',
      'Field _backup [OrdersController] 8',
      'Property Count [OrdersController] 9',
      'Property Name [OrdersController] 10',
      'Event Changed [OrdersController] 11',
      'Property Pairs [OrdersController] 12',
      'Method Get [OrdersController] 17',
      'Method Split [OrdersController] 19',
      'Method Convert [OrdersController] 21',
      'Enum Status [OrdersController] 25',
      'EnumMember Draft [OrdersController.Status] 25',
      'EnumMember Sent [OrdersController.Status] 25',
      'Class Line [OrdersController] 27',
      'Struct Point [OrdersController] 28',
      'Interface IHidden [OrdersController] 29',
      'Method Run [OrdersController.IHidden] 29',
    ]);
  });

  it('uses block namespaces as containers', () => {
    expect(decls('A.cs', 'namespace A.B { namespace C { public class D { } } }')).toEqual(['Class D [A.B.C] 1']);
  });
});

describe('Kotlin', () => {
  it('lists classes, primary constructor properties, objects and functions', () => {
    const text = `package com.acme

@Entity
data class User(val id: Long, private var name: String = "x", age: Int) : Base(), Named {
  val label: String
    get() = "$name \${id}"
  lateinit var repo: Repo

  fun greet(other: User): String = "hi"

  fun <T> List<T>.second(): T = this[1]

  companion object {
    const val MAX = 3
    fun create(): User = User(1, "a", 2)
  }

  constructor(id: Long) : this(id, "", 0)
}

enum class Color(val rgb: Int) { RED(0xFF0000), GREEN(0x00FF00) { override fun x() = 1 }; fun hex() = "" }

fun interface Action { fun run() }
object Registry { val all = mutableListOf<User>() }
typealias Users = List<User>
val String.shout: String get() = uppercase()
private fun topLevel() { val local = 1 }`;
    expect(decls('User.kt', text)).toEqual([
      'Class User [com.acme] 4',
      'Property id [User] 4',
      'Property name [User] 4',
      'Property label [User] 5',
      'Property repo [User] 7',
      'Method greet [User] 9',
      'Method second [User] 11',
      'Property MAX [User] 14',
      'Method create [User] 15',
      'Enum Color [com.acme] 21',
      'Property rgb [Color] 21',
      'EnumMember RED [Color] 21',
      'EnumMember GREEN [Color] 21',
      'Method hex [Color] 21',
      'Interface Action [com.acme] 23',
      'Method run [Action] 23',
      'Class Registry [com.acme] 24',
      'Property all [Registry] 24',
      'Interface Users [com.acme] 25',
      'Variable shout [com.acme] 26',
      'Function topLevel [com.acme] 27',
    ]);
  });
});

describe('Go', () => {
  it('lists functions, methods with their receiver, types and grouped declarations', () => {
    const text = `package store

import (
  "fmt"
)

const (
  MaxItems = 10
  minItems, defaultItems = 1, 5
)

var cache = map[string]int{"a": 1}

type Store struct {
  items []Item \`json:"items"\`
  A, B  int
  *Embedded
}

type Reader interface {
  Read(p []byte) (int, error)
  io.Closer
}

type (
  ID string
  Pair[T any] struct{ a, b T }
)

func New() *Store { return &Store{} }

func (s *Store) Add(item Item) error {
  if s == nil { return fmt.Errorf("nil") }
  return nil
}

func (l List[T]) Len() int { return 0 }`;
    expect(decls('store.go', text)).toEqual([
      'Constant MaxItems [store] 8',
      'Constant minItems [store] 9',
      'Constant defaultItems [store] 9',
      'Variable cache [store] 12',
      'Struct Store [store] 14',
      'Field items [Store] 15',
      'Field A [Store] 16',
      'Field B [Store] 16',
      'Interface Reader [store] 20',
      'Method Read [Reader] 21',
      'Class ID [store] 26',
      'Struct Pair [store] 27',
      'Function New [store] 30',
      'Method Add [Store] 32',
      'Method Len [List] 37',
    ]);
  });
});

describe('Swift', () => {
  it('lists types, extensions, enum cases and members', () => {
    const text = `import Foundation

@MainActor
final class Player: ObservableObject {
  @Published private(set) var isPlaying = false
  static let shared = Player()
  var title: String { "x \\(name)" }
  init(url: URL) {}
  class func make() -> Player { Player(url: url) }
  func play() { let local = 1 }
}

enum Mode { case idle, playing(Int)
  case stopped
}

extension Player.Item: Codable {
  func encode() {}
}

protocol Playable { func play() }
let defaultVolume = 0.5
func helper() {}`;
    expect(decls('Player.swift', text)).toEqual([
      'Class Player 4',
      'Property isPlaying [Player] 5',
      'Property shared [Player] 6',
      'Property title [Player] 7',
      'Method make [Player] 9',
      'Method play [Player] 10',
      'Enum Mode 13',
      'EnumMember idle [Mode] 13',
      'EnumMember playing [Mode] 13',
      'EnumMember stopped [Mode] 14',
      'Method encode [Player.Item] 18',
      'Interface Playable 21',
      'Method play [Playable] 21',
      'Constant defaultVolume 22',
      'Function helper 23',
    ]);
  });
});

describe('Python', () => {
  it('lists classes, functions and module or class variables', () => {
    const text = `"""Module docstring with class Fake: inside."""
import os
MAX_SIZE = 10
a, b = 1, 2
if TYPE_CHECKING:
    from x import Y
try:
    import fast
except ImportError:
    def fast(): pass

@dataclass
class User(Base):
    name: str
    age: int = 0

    def __init__(self, name):
        self.name = name
        def inner(): pass

    async def load(self):
        x = 1

    class Meta:
        ordering = ["name"]

def helper(
    a,
    b,
): return a
X = 1; Y = 2`;
    expect(decls('user.py', text)).toEqual([
      'Constant MAX_SIZE 3',
      'Variable a 4',
      'Variable b 4',
      'Function fast 10',
      'Class User 13',
      'Field name [User] 14',
      'Field age [User] 15',
      'Method load [User] 21',
      'Class Meta [User] 24',
      'Field ordering [User.Meta] 25',
      'Function helper 27',
      'Constant X 31',
      'Constant Y 31',
    ]);
  });
});

describe('languages', () => {
  it('maps file names to the indexed languages', () => {
    expect(['A.java', 'b.tsx', 'c.mjs', 'd.min.js', 'e.kt', 'f.cs', 'g.go', 'h.swift', 'i.py', 'j.rs', 'Makefile'].map(languageOf)).toEqual([
      'java',
      'typescript',
      'javascript',
      undefined,
      'kotlin',
      'csharp',
      'go',
      'swift',
      'python',
      undefined,
      undefined,
    ]);
  });

  it('skips minified files', () => {
    expect(extractSymbols('bundle.js', `function a(){}${';var x=1'.repeat(5000)}`)).toEqual([]);
  });
});
