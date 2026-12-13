#!/usr/bin/env python3
"""Собирает компактные данные PWA из assets нативного VetVoice.

    python tools/build_data.py <путь-к-vetvoice/assets/data> <путь-к-pwa/data>

Нативная база (drugs_calc.json, ~10 МБ pretty-print) сжимается в два файла:
  index.json — лёгкий индекс для мгновенного поиска и списков;
  drugs.json — полные записи без пустых полей, грузится в фоне и кешируется SW.
Реестр (drugs_registry.json, 10 МБ) не берём: все его торговые названия уже
есть в drugs_calc, а реестровая ветка расчёта в нативке подписывает таблетки
как «мл».
"""
import json
import os
import sys

ANIMAL_SYNONYMS = {
    "птицы": "Птица",
    "птица": "Птица",
    "куры": "Птица",
    "кур": "Птица",
    "пчелы": "Пчёлы",
    "пушные": "Пушные звери",
}

DRUG_FIELDS = (
    "id", "name", "inn", "form", "form_type", "unit", "concentration",
    "concentration_unit", "concentration_text", "dose_per_kg", "dose_min",
    "dose_max", "dose_unit", "concentration_me", "method", "frequency",
    "course_days", "withdrawal_days", "withdrawal_text", "fixed_dose",
    "side_effects", "category", "subcategory", "indications",
    "calculator_applicable", "animals", "animal_specific", "contraindications",
    "vaccine_specific",
)
SPECIES_DOSE_FIELDS = (
    "dose_per_kg", "dose_min", "dose_max", "dose_unit", "dose_me_per_kg",
    "dose_me_min", "dose_me_max", "frequency", "notes", "warnings", "side_effects",
)


def compact(obj, fields=None):
    """Копия dict без пустых значений: null, "", 0, false, пустые коллекции.

    Приложение читает отсутствующее поле как 0/false/пусто. Единственное
    исключение — calculator_applicable: явный false значит «только справочная
    карточка», поэтому остаётся.
    """
    out = {}
    for k, v in obj.items():
        if fields is not None and k not in fields:
            continue
        if k == "calculator_applicable":
            out[k] = bool(v)
            continue
        if v is None or v == "" or v == 0 or v is False or v == [] or v == {}:
            continue
        if isinstance(v, dict):
            v = compact(v)
            if not v:
                continue
        out[k] = v
    return out


def main():
    src, dst = sys.argv[1], sys.argv[2]
    os.makedirs(dst, exist_ok=True)

    def load(name):
        with open(os.path.join(src, name), encoding="utf-8") as f:
            return json.load(f)

    calc = load("drugs_calc.json")
    animals = calc["animals"]
    names = [a["name"] for a in animals]
    bits = {n: 1 << i for i, n in enumerate(names)}
    alias = {n.lower().replace("ё", "е"): n for n in names}
    alias.update(ANIMAL_SYNONYMS)

    drugs, index, orphan_species = [], [], 0
    for raw in calc["drugs_calc"]:
        d = compact(raw, DRUG_FIELDS)
        # Строковая концентрация («5 МЕ, 10 МЕ») — не число для расчёта:
        # в PWA живёт как concentration_text (контракт Dart-модели).
        if isinstance(d.get("concentration"), str):
            d["concentration_text"] = d.pop("concentration")
        if "concentration_text" in d and "concentration" in d and not d["concentration"]:
            del d["concentration"]
        species = d.pop("animals", None) or []
        clean = []
        for s in species:
            if isinstance(s, str):
                key = s.lower().replace("ё", "е").strip()
                if key in ("все виды", "все"):
                    # Нативный реестр так помечает универсальные позиции.
                    clean.extend(names)
                elif key in alias:
                    clean.append(alias[key])
                elif key and key != "не указано":
                    orphan_species += 1
        d["animals"] = clean
        if "animal_specific" in d:
            d["animal_specific"] = {
                k: compact(v, SPECIES_DOSE_FIELDS)
                for k, v in raw["animal_specific"].items()
                if isinstance(v, dict) and compact(v, SPECIES_DOSE_FIELDS)
            }
            if not d["animal_specific"]:
                del d["animal_specific"]
        drugs.append(d)
        mask = 0
        for s in clean:
            mask |= bits[s]
        selectable = 1 if (raw.get("calculator_applicable") or raw.get("fixed_dose")) else 0
        index.append([d["id"], d["name"], d.get("inn", ""), mask, selectable])

    animals_out = [
        {k: v for k, v in a.items() if k not in ("icon", "description")} for a in animals
    ]
    out_meta = {"version": calc.get("version"), "last_updated": calc.get("last_updated"),
                "source": "VetVoice drugs_calc.json"}
    small = {
        "mia_classes": "mia_classes.json",
        "mia_drugs": "mia_drugs.json",
        "withdrawal": "advanced/withdrawal_by_product.json",
        "interactions": "advanced/drug_interactions.json",
        "side_effects": "advanced/side_effects.json",
        "diseases": "diseases.json",
        "emergency": "advanced/emergency_protocols.json",
        "antidotes": "advanced/antidotes.json",
        "fluid": "advanced/fluid_therapy.json",
        # Чтобы веб был ближе к нативке: протоколы лечения и корректировки
        # доз по возрасту/беременности/лактации.
        "protocols": "advanced/treatment_protocols.json",
        "dose_adjustments": "advanced/dose_adjustments.json",
    }
    for key, name in small.items():
        with open(os.path.join(dst, key + ".json"), "w", encoding="utf-8") as f:
            json.dump(load(name), f, ensure_ascii=False, separators=(",", ":"))

    for name, obj in (("animals", {"animals": animals_out, **out_meta}),
                      ("index", index), ("drugs", drugs)):
        with open(os.path.join(dst, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))

    total = 0
    for name in sorted(os.listdir(dst)):
        size = os.path.getsize(os.path.join(dst, name))
        total += size
        print(f"{size / 1024:9.0f} KB  {name}")
    print(f"{total / 1024:9.0f} KB  всего; препаратов {len(drugs)}; "
          f"видов вне справочника {orphan_species}")


if __name__ == "__main__":
    main()
