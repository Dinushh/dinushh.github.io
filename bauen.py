# Ver-/Entschlüsseln. Der Schlüssel wird nie gespeichert, nur über die Umgebungsvariable SCHLUESSEL übergeben.
#   python3 bauen.py zu  <klartext-ordner> <repo>   (index.html + m/  ->  seite.bin + m/)
#   python3 bauen.py auf <repo> <klartext-ordner>
import base64, json, os, secrets, shutil, sys
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

k = os.environ['SCHLUESSEL'].split('.')[0]
aes = AESGCM(HKDF(hashes.SHA256(), 32, bytes(32), b'seite').derive(base64.urlsafe_b64decode(k + '=' * (-len(k) % 4))))
def zu(b): iv = os.urandom(12); return iv + aes.encrypt(iv, b, None)      # IV + Chiffrat
def auf(b): return aes.decrypt(b[:12], b[12:], None)
def paket(html):                                                          # window.PAKET finden
    a = html.index('window.PAKET = ') + 15
    P, n = json.JSONDecoder().raw_decode(html[a:]); return a, a + n, P
def setze(html, a, e, P): return html[:a] + json.dumps(P, ensure_ascii=False, separators=(',', ':')) + html[e:]

modus, von, nach = sys.argv[1:4]
os.makedirs(os.path.join(nach, 'm'), exist_ok=True)
if modus == 'zu':
    html = open(os.path.join(von, 'index.html'), encoding='utf-8').read()
    a, e, P = paket(html)
    alt, behalten = {}, set()                                              # bisheriger Stand
    if os.path.exists(os.path.join(nach, 'seite.bin')):
        alt = paket(auf(open(os.path.join(nach, 'seite.bin'), 'rb').read()).decode())[2]
    for key, pfad in P.items():
        daten = open(os.path.join(von, pfad), 'rb').read()
        name = alt[key][2:].split('.')[0] if key in alt else None
        if not name or auf(open(os.path.join(nach, 'm', name), 'rb').read()) != daten:
            name = secrets.token_hex(8)                                    # nichtssagender Dateiname
            open(os.path.join(nach, 'm', name), 'wb').write(zu(daten))
        behalten.add(name)
        P[key] = f"p/{name}.{pfad.rsplit('.', 1)[1]}"
    for f in set(os.listdir(os.path.join(nach, 'm'))) - behalten:          # Verwaistes löschen
        os.remove(os.path.join(nach, 'm', f))
    open(os.path.join(nach, 'seite.bin'), 'wb').write(zu(setze(html, a, e, P).encode()))
else:
    html = auf(open(os.path.join(von, 'seite.bin'), 'rb').read()).decode()
    a, e, P = paket(html)
    for key, pfad in P.items():
        name, endung = pfad[2:].split('.')
        P[key] = f"m/{key.replace('/', '_')}.{endung}"
        open(os.path.join(nach, P[key]), 'wb').write(auf(open(os.path.join(von, 'm', name), 'rb').read()))
    open(os.path.join(nach, 'index.html'), 'w', encoding='utf-8').write(setze(html, a, e, P))
