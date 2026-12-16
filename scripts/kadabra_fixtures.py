"""Pin the synthetic CSV examples linked from the Dagflow guides."""

import hashlib


DOCUMENTED_CSV_SHA256 = {
    "docs/mimic-entrada.csv": "a102a8f35873d0245203e0b461bc69a6d670018c68c02d86f8b2620854d1f7b8",
    "docs/mimic-ventas/actual.csv": "3bd2106a4d5ff9cd9a52cd0b81d9e42e0d55a10d3a72d09cc9acdee7bac8dbac",
    "docs/mimic-ventas/catalogo.csv": "02bbb44b2904f28cd74c2af7f8aac95d90071a5d7d9b1b171e1a63cf8b89e6b6",
    "docs/mimic-ventas/control.csv": "4ff38f1b95dade9c232f4c7c04625cd82b7865f28b3c01f24080d7ed25b92b58",
    "docs/mimic-ventas/ejemplo.csv": "83ad9bb2b0a2ec971e38cc28cca7804630e289910ba71cf321596ea22c9ae3ff",
    "docs/mimic-ventas/reserva.csv": "0994725f70e3d20cefb5c002513d609034a81dfbd54297e9e845a2ff22352398",
    "docs/mimic-ventas/resultado.csv": "7749628d7db428554a1d36fc3c78072bf303c3cce9672e621c5e5d8144b0a34c",
    "docs/semantic-catalogo-ejemplo.csv": "b0641c49ac6d2e4f3f5e7da75456a354dafe754af24285b54beea9381907efef",
    "docs/semantic-catalogo-externo.csv": "f88f7b597a9a0e31fd421539e5a1188be2417087b12a3a4f3f26014ee40bf4a4",
}


def matches_documented_csv(relative: str, content: bytes) -> bool:
    expected = DOCUMENTED_CSV_SHA256.get(relative)
    return expected == hashlib.sha256(content.replace(b"\r\n", b"\n")).hexdigest()
