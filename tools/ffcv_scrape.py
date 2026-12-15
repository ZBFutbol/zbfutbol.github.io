"""Descarrega de la FFCV tots els grups de Primera, Segona i Tercera FFCV (sènior masculí):
calendari, resultats, escuts i actes (sense fotos ni noms d'àrbitres).
Escriu data/ffcv.json, data/actas/<codacta>.json i data/crests/<codequip>.png.
Pensat per a GitHub Actions. Les actes tancades es guarden i no es tornen a demanar."""
import json, os, re, sys, time, io, concurrent.futures as cf
import urllib.request, urllib.parse

BASE = 'https://www.ffcv.es/competiciones/api/'
OUT = os.path.join(os.path.dirname(__file__), '..', 'data')
CATS = {'primera': r'^Primera FFCV$', 'segona': r'^Segona FFCV$', 'tercera': r'^Tercera FFCV$'}
UA = {'User-Agent': 'Mozilla/5.0 (ZB futbol; +https://zbfutbol.github.io)', 'Accept': 'application/json'}

def get(path, **q):
    url = BASE + path + ('?' + urllib.parse.urlencode(q) if q else '')
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.loads(r.read().decode('utf-8', 'replace'))
        except Exception as e:
            if i == 3: raise
            time.sleep(2 + 3 * i)

def raw(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()

def compact_acta(o):
    """Format compacte que entén mk_actas: sense fotos ni àrbitres."""
    def side(s, e1, esq):
        p = [[j['codjugador'], j.get('dorsal', ''), j.get('nombre_jugador', ''), int(j.get('titular') == '1'), int(j.get('capitan') == '1'), int(j.get('portero') == '1')] for j in o.get(f'jugadores_equipo_{s}', [])]
        g = [[int(x.get('minuto') or 0), x['codjugador'], x.get('tipo_gol', '100'), x.get('nombre_jugador', '')] for x in o.get(f'goles_equipo_{s}', [])]
        t = [[int(x.get('minuto') or 0), x['codjugador'], x.get('codigo_tipo_amonestacion', '100'), int(x.get('segunda_amarilla') == '1'), x.get('nombre_jugador', '')] for x in o.get(f'tarjetas_equipo_{s}', [])]
        sb = [[int(x.get('minuto') or 0), x.get('codjugador_entra'), x.get('codjugador_sale')] for x in o.get(f'sustituciones_equipo_{s}', [])]
        am = [[int(x.get('minuto') or 0), x.get('dorsal'), x.get('nombre', ''), x.get('motivo', '')] for x in o.get(f'amonestaciones_jugadores_{s}', [])]
        ex = [[int(x.get('minuto') or 0), x.get('dorsal'), x.get('nombre', ''), x.get('motivo', '')] for x in o.get(f'expulsiones_jugadores_{s}', [])]
        return {'p': p, 'g': g, 't': t, 's': sb, 'am': am, 'ex': ex, 'e': (o.get(e1) or '').strip(), 'es': o.get(esq, '')}
    return {'c': o.get('campo', ''), 'gl': o.get('goles_local'), 'gv': o.get('goles_visitante'), 'cl': o.get('codigo_equipo_local'),
            'cerrada': o.get('acta_cerrada'), 'susp': o.get('suspendido'),
            'L': side('local', 'entrenador_local', 'esquema_local'), 'V': side('visitante', 'entrenador_visitante', 'esquema_visitante')}

def main():
    os.makedirs(f'{OUT}/actas', exist_ok=True); os.makedirs(f'{OUT}/crests', exist_ok=True)
    temps = get('filtros/temporadas_fetch.php')
    tlist = temps.get('temporadas') or temps.get('data') or []
    season = max(tlist, key=lambda t: int(t['cod_temporada']))
    comps = get('filtros/competiciones_fetch.php', temporada=season['cod_temporada'])['competiciones']
    out = {'season': season, 'updated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'groups': []}
    crest_url, todo = {}, []
    for cat, rx in CATS.items():
        comp = next(c for c in comps if re.match(rx, c['nombre'].strip()) and c['TipoJuego'] == 'Futbol-11')
        for g in get('filtros/grupos_fetch.php', cod_competicion=comp['codigo'])['grupos']:
            n = int(re.sub(r'\D', '', g['nombre']))
            grp = {'cat': cat, 'n': n, 'code': g['codigo'], 'comp': comp['codigo'], 'teams': {}, 'rounds': []}
            for j in get('filtros/jornadas_fetch.php', cod_grupo=g['codigo'])['jornadas']:
                d = get('partidos/resultados_por_grupo_jornada_data.php', cod_temporada=season['cod_temporada'], cod_competicion=comp['codigo'], cod_grupo=g['codigo'], cod_jornada=j['codjornada'])
                ms = []
                for p in d.get('partidos', []):
                    for side in ('local', 'visitante'):
                        grp['teams'].setdefault(p[f'cod_equipo_{side}'], {'name': p[side].strip()})
                        if p.get(f'escudo_{side}'): crest_url[p[f'cod_equipo_{side}']] = p[f'escudo_{side}']
                    ms.append({k: p.get(k) for k in ('fecha', 'hora', 'cod_equipo_local', 'cod_equipo_visitante', 'resultado', 'resultado_provisional', 'codacta', 'estado', 'motivo_estado', 'retirado_local', 'retirado_visitante')})
                    if p.get('codacta') and re.match(r'^\d+ - \d+$', p.get('resultado') or '') and p.get('resultado_provisional') != '1':
                        todo.append(p['codacta'])
                grp['rounds'].append({'n': int(j['codjornada']), 'date': j.get('fecha_jornada'), 'matches': ms})
            out['groups'].append(grp)
            print(cat, n, len(grp['teams']), 'equips', flush=True)
    json.dump(out, open(f'{OUT}/ffcv.json', 'w'), ensure_ascii=False, separators=(',', ':'))

    def fetch_acta(code):
        path = f'{OUT}/actas/{code}.json'
        if os.path.exists(path):
            if json.load(open(path)).get('cerrada') == '1': return 0
        o = get('partidos/ficha_partido_ajax.php', cod_partido=code)
        json.dump(compact_acta(o), open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
        return 1
    limit = int(os.environ.get('ACTA_LIMIT', '100000'))
    with cf.ThreadPoolExecutor(4) as ex:
        n = sum(ex.map(fetch_acta, todo[:limit]))
    print('actes noves o actualitzades', n, 'de', len(todo), flush=True)

    try:
        from PIL import Image
        for code, url in crest_url.items():
            path = f'{OUT}/crests/{code}.png'
            if os.path.exists(path): continue
            try:
                im = Image.open(io.BytesIO(raw('https://www.ffcv.es' + url.split('?')[0]))).convert('RGBA'); im.thumbnail((120, 120)); im.save(path)
            except Exception as e:
                print('escut', code, e)
    except ImportError:
        print('sense PIL: no es baixen escuts')

if __name__ == '__main__':
    import traceback
    os.makedirs(OUT, exist_ok=True)
    try:
        main(); msg = 'ok'
    except Exception:
        msg = traceback.format_exc()
    open(f'{OUT}/scrape_log.txt', 'w').write(time.strftime('%Y-%m-%d %H:%M:%S UTC\n', time.gmtime()) + msg)
    print(msg)
