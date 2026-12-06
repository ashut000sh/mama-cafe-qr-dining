from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.core.management.base import BaseCommand
from django.db import transaction

from cafe.models import Category, DiningTable, MenuItem
from cafe.permissions import ROLES

MENU = [
    ("Momo", "🥟", [
        ("Veg Steam Momo", "भेज म:म:", "Ten handmade dumplings with cabbage, paneer and our tomato-sesame chutney.", 180, 12, "veg", True),
        ("Chicken Steam Momo", "चिकन म:म:", "Juicy minced chicken, ginger and coriander, steamed fresh to order.", 220, 12, "", True),
        ("Buff Jhol Momo", "बफ झोल म:म:", "Buffalo momo swimming in a warm, tangy sesame-tomato soup.", 250, 15, "spicy", False),
        ("Chicken C-Momo", "सी म:म:", "Pan-tossed momo in a fiery chilli, onion and capsicum sauce.", 260, 15, "spicy", False),
        ("Paneer Kothey Momo", "कोठे म:म:", "Half-fried, half-steamed with a crisp golden base.", 230, 15, "veg", False),
    ]),
    ("Meals", "🍛", [
        ("Veg Thakali Set", "भेज थकाली खाना", "Rice, black lentil daal, seasonal tarkari, saag, achar and papad.", 380, 18, "veg,gluten-free", True),
        ("Chicken Thakali Set", "चिकन थकाली खाना", "The full Thakali set with home-style chicken curry.", 480, 20, "gluten-free", False),
        ("Chicken Chowmein", "चाउमिन", "Wok-fried noodles with vegetables and chicken.", 220, 12, "", False),
        ("Veg Fried Rice", "फ्राइड राइस", "Fragrant rice tossed with egg-free vegetables and spring onion.", 200, 12, "veg", False),
        ("Thukpa", "थुक्पा", "Himalayan noodle soup with vegetables and a warming broth.", 230, 14, "veg", False),
    ]),
    ("Snacks", "🍟", [
        ("Chicken Sekuwa", "सेकुवा", "Charcoal-grilled chicken skewers marinated in timur and spices.", 320, 18, "spicy,gluten-free", True),
        ("Aloo Chop", "आलु चप", "Crispy spiced potato fritters with green chutney.", 120, 8, "veg", False),
        ("Wai Wai Sadeko", "वाइवाइ सादेको", "Crunchy noodle salad with onion, tomato, chilli and lemon.", 140, 6, "veg,spicy", False),
        ("French Fries", "फ्रेन्च फ्राइज", "Golden fries with house masala salt.", 150, 8, "veg", False),
    ]),
    ("Hot Drinks", "☕", [
        ("Masala Chiya", "मसला चिया", "Milk tea brewed with cardamom, ginger and clove.", 60, 4, "veg,gluten-free", True),
        ("Black Coffee", "कालो कफी", "Freshly brewed Nepali arabica.", 120, 4, "vegan,gluten-free", False),
        ("Cappuccino", "क्यापुचिनो", "Espresso with steamed milk and a thick foam cap.", 180, 5, "veg,gluten-free", False),
        ("Hot Lemon Honey Ginger", "हट लेमन", "The cure for a Kathmandu winter.", 110, 4, "veg,gluten-free", False),
    ]),
    ("Cold Drinks", "🥤", [
        ("Sweet Lassi", "मिठो लस्सी", "Thick churned yoghurt with a hint of cardamom.", 150, 4, "veg,gluten-free", False),
        ("Iced Lemon Tea", "आइस्ड लेमन टी", "Brewed black tea over ice with fresh lemon.", 140, 3, "vegan,gluten-free", False),
        ("Mango Smoothie", "आँप स्मूदी", "Seasonal mango blended with yoghurt.", 200, 5, "veg,gluten-free", False),
    ]),
    ("Desserts", "🍮", [
        ("Juju Dhau", "जुजु धौ", "Bhaktapur's king curd, rich and sweet.", 130, 2, "veg,gluten-free", True),
        ("Sel Roti with Tea", "सेल रोटी", "Crisp ring-shaped rice bread served with chiya.", 150, 6, "veg", False),
        ("Chocolate Brownie", "ब्राउनी", "Warm fudge brownie with a scoop of vanilla.", 220, 5, "veg", False),
    ]),
]

STAFF = [
    ("manager", "manager123", "manager", "Sita", "Shrestha"),
    ("kitchen", "kitchen123", "kitchen", "Ram", "Gurung"),
    ("server", "server123", "server", "Anita", "Tamang"),
]


class Command(BaseCommand):
    help = "Load demo tables, menu and staff accounts for Mama Cafe."

    def add_arguments(self, parser):
        parser.add_argument("--tables", type=int, default=10)

    @transaction.atomic
    def handle(self, *args, **opts):
        for role in ROLES:
            Group.objects.get_or_create(name=role)

        for n in range(1, opts["tables"] + 1):
            label = "Window" if n <= 3 else ("Terrace" if n >= opts["tables"] - 1 else "Main hall")
            DiningTable.objects.get_or_create(number=n, defaults={"label": label, "seats": 2 if n <= 3 else 4})

        for c_idx, (cat_name, icon, items) in enumerate(MENU):
            cat, _ = Category.objects.update_or_create(name=cat_name, defaults={"icon": icon, "sort_order": c_idx})
            for i_idx, (name, np, desc, price, prep, diet, featured) in enumerate(items):
                MenuItem.objects.update_or_create(
                    name=name,
                    defaults=dict(
                        category=cat, name_np=np, description=desc, price=Decimal(price), prep_minutes=prep,
                        dietary=diet, emoji=icon, is_featured=featured, sort_order=i_idx,
                    ),
                )

        for username, pw, role, first, last in STAFF:
            user, created = User.objects.get_or_create(username=username, defaults={"first_name": first, "last_name": last})
            if created:
                user.set_password(pw)
                user.save()
            user.groups.add(Group.objects.get(name=role))

        if not User.objects.filter(is_superuser=True).exists():
            User.objects.create_superuser("admin", "", "admin12345")

        self.stdout.write(self.style.SUCCESS("Demo data ready."))
        for t in DiningTable.objects.all()[:3]:
            self.stdout.write(f"  Table {t.number}: /t/{t.token}")
        self.stdout.write("  Staff logins: manager/manager123, kitchen/kitchen123, server/server123")
