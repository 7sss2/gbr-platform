"""Writes mobile/store.config.json (EAS Metadata) and checks App Store length limits.

Run from mobile/: python3 store/build-config.py
"""
import json

SITE = "https://globalbestrecords.org"
# The site's language folder for each App Store locale.
SITE_LANG = {"ru": "ru", "en-US": "en", "fr-FR": "fr"}
TITLE = "Global Best Of Records"
SHOTS = "./store/screenshots/"

INFO = {
    "ru": {
        "subtitle": "Книга рекордов Азии и Африки",
        "keywords": ["рекорды", "книга рекордов", "мировой рекорд", "реестр", "сертификат",
                     "достижения", "Азия", "Африка", "GBR", "IRWR"],
        "promoText": "Реестр мировых рекордов 102 стран Азии и Африки. Ищите рекорды, проверяйте "
                     "сертификаты по QR-коду и подавайте заявку на свой рекорд.",
        "description": """Global Best Of Records (GBR) — книга мировых рекордов для Азии и Африки. В приложении собран официальный реестр рекордов 102 стран, и здесь же можно подать заявку на собственный рекорд.

РЕЕСТР РЕКОРДОВ
• Сотни подтверждённых рекордов в 10 категориях: спорт и параспорт, культура и искусство, архитектура, природа, экономика и другие.
• Поиск по названию, имени владельца или номеру записи (Record ID).
• Страница каждого рекорда: описание, результат, дата и место, страна и фотографии.

ПРОВЕРКА СЕРТИФИКАТОВ
• Каждый сертификат GBR можно проверить по QR-коду или номеру: приложение покажет, настоящий ли он и кому выдан.

ЗАЯВКА НА РЕКОРД
• Расскажите о своём достижении за пару минут: имя, фамилия, возраст, телефон, e-mail и описание.
• Следите за статусом заявки в кабинете и получайте уведомления, когда он меняется.
• За участников младше 18 лет заявку подтверждает родитель или законный представитель.

НА ВАШЕМ ЯЗЫКЕ
• Русский, английский и французский.

Отправка заявки не означает, что рекорд зарегистрирован: каждую заявку рассматривает команда GBR. Мы бережно относимся к персональным данным: телефон, e-mail и возраст никогда не публикуются, а показ имени в реестре можно отключить.""",
    },
    "en-US": {
        "subtitle": "Book of Records: Asia & Africa",
        "keywords": ["records", "world record", "book of records", "registry", "certificate",
                     "achievement", "Asia", "Africa", "GBR", "IRWR"],
        "promoText": "The world records registry of 102 countries of Asia and Africa. Browse records, "
                     "verify certificates by QR code and apply for your own record.",
        "description": """Global Best Of Records (GBR) is the world book of records for Asia and Africa. The app holds the official registry of records from 102 countries, and lets you apply for a record of your own.

RECORDS REGISTRY
• Hundreds of confirmed records in 10 categories: sport and para sport, culture and art, architecture, nature, economy and more.
• Search by title, holder's name or Record ID.
• A page for every record: description, result, date and place, country and photos.

CERTIFICATE CHECK
• Every GBR certificate can be checked by its QR code or number: the app shows whether it is genuine and who it was issued to.

APPLY FOR A RECORD
• Tell us about your achievement in a couple of minutes: first name, last name, age, phone, e-mail and a description.
• Follow your application's status in the cabinet and get notified when it changes.
• For applicants under 18, a parent or legal guardian confirms the application.

IN YOUR LANGUAGE
• English, Russian and French.

Submitting an application does not mean the record is registered: the GBR team reviews every application. We take care of personal data: phone, e-mail and age are never published, and you can hide your name in the registry.""",
    },
    "fr-FR": {
        "subtitle": "Records d'Asie et d'Afrique",
        "keywords": ["records", "record du monde", "livre des records", "registre", "certificat",
                     "exploit", "Asie", "Afrique", "GBR"],
        "promoText": "Le registre des records du monde de 102 pays d'Asie et d'Afrique. Parcourez les records, "
                     "vérifiez les certificats par QR code et déposez votre propre record.",
        "description": """Global Best Of Records (GBR) est le livre des records du monde pour l'Asie et l'Afrique. L'application réunit le registre officiel des records de 102 pays et permet de déposer une demande pour votre propre record.

REGISTRE DES RECORDS
• Des centaines de records confirmés dans 10 catégories : sport et parasport, culture et art, architecture, nature, économie et plus encore.
• Recherche par titre, nom du détenteur ou numéro d'enregistrement (Record ID).
• Une page pour chaque record : description, résultat, date et lieu, pays et photos.

VÉRIFICATION DES CERTIFICATS
• Chaque certificat GBR se vérifie par son QR code ou son numéro : l'application indique s'il est authentique et à qui il a été délivré.

DEMANDE DE RECORD
• Présentez votre exploit en quelques minutes : prénom, nom, âge, téléphone, e-mail et description.
• Suivez le statut de votre demande dans votre espace et recevez une notification à chaque changement.
• Pour les moins de 18 ans, un parent ou représentant légal confirme la demande.

DANS VOTRE LANGUE
• Français, anglais et russe.

Le dépôt d'une demande ne signifie pas que le record est enregistré : l'équipe GBR examine chaque demande. Nous protégeons vos données personnelles : le téléphone, l'e-mail et l'âge ne sont jamais publiés, et vous pouvez masquer votre nom dans le registre.""",
    },
}

SCREENSHOTS = {
    "ru": ["01-home-ru.jpg", "02-registry-ru.jpg", "03-record-ru.jpg", "04-apply-ru.jpg"],
    "en-US": ["01-home-en.jpg", "02-registry-ru.jpg", "03-record-ru.jpg", "04-apply-ru.jpg"],
    "fr-FR": ["01-home-fr.jpg", "02-registry-ru.jpg", "03-record-ru.jpg", "04-apply-ru.jpg"],
}

LIMITS = {"title": 30, "subtitle": 30, "promoText": 170, "description": 4000}


def locale_info(locale: str, texts: dict) -> dict:
    info = {
        "title": TITLE,
        **texts,
        "marketingUrl": f"{SITE}/{SITE_LANG[locale]}/",
        "supportUrl": f"{SITE}/{SITE_LANG[locale]}/contacts/",
        "privacyPolicyUrl": f"{SITE}/{SITE_LANG[locale]}/privacy/",
        # APP_IPHONE_67 is the 6.9"/6.7" slot; the files are 1320x2868 JPEGs (Apple rejects PNGs with alpha).
        "screenshots": {"APP_IPHONE_67": [SHOTS + name for name in SCREENSHOTS[locale]]},
    }
    for field, limit in LIMITS.items():
        assert len(info[field]) <= limit, f"{locale}.{field}: {len(info[field])} > {limit}"
    keywords = ",".join(info["keywords"])
    assert len(keywords) <= 100, f"{locale}.keywords: {len(keywords)} > 100"
    return info


NONE_RATINGS = [
    "alcoholTobaccoOrDrugUseOrReferences", "contests", "gamblingSimulated", "horrorOrFearThemes",
    "matureOrSuggestiveThemes", "medicalOrTreatmentInformation", "profanityOrCrudeHumor",
    "sexualContentGraphicAndNudity", "sexualContentOrNudity", "violenceCartoonOrFantasy",
    "violenceRealistic", "violenceRealisticProlongedGraphicOrSadistic", "gunsOrOtherWeapons",
]
NO_FLAGS = [
    "gambling", "unrestrictedWebAccess", "seventeenPlus", "lootBox", "advertising", "ageAssurance",
    "healthOrWellnessTopics", "messagingAndChat", "parentalControls", "userGeneratedContent",
]

config = {
    "configVersion": 0,
    "apple": {
        "copyright": "2026 Global Best of Records",
        "categories": ["REFERENCE", "ENTERTAINMENT"],
        "advisory": {
            **{key: "NONE" for key in NONE_RATINGS},
            **{key: False for key in NO_FLAGS},
            "kidsAgeBand": None,
            "ageRatingOverride": "NONE",
            "koreaAgeRatingOverride": "NONE",
        },
        "info": {locale: locale_info(locale, texts) for locale, texts in INFO.items()},
    },
}

with open("store.config.json", "w", encoding="utf-8") as out:
    json.dump(config, out, ensure_ascii=False, indent=2)
    out.write("\n")
print("store.config.json written")
