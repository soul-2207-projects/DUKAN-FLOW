const image = (photoId) =>
  `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=400&q=80`;

const foodPhotos = {
  noodles: image("photo-1569718212165-3a8278d5f624"),
  samosa: image("photo-1601050690597-df0568f70950"),
  chai: image("photo-1571934811356-5cc061b6821f"),
  coffee: image("photo-1509042239860-f550ce710b93"),
  momos: image("photo-1563245372-f21724e3856d"),
  burger: image("photo-1568901346375-23c9450c58cd"),
  pizza: image("photo-1513104890138-7c749659a591"),
  sandwich: image("photo-1528735602780-2552fd46c7af"),
  paratha: image("photo-1606491956689-2ea866880c84"),
  rice: image("photo-1512058564366-18510be2db19"),
  paneer: image("photo-1631452180519-c014fe946bc7"),
  pasta: image("photo-1473093295043-cdd812d0e601"),
  fries: image("photo-1573080496219-bb080dd4f877"),
  biryani: image("photo-1563379091339-03246963d51a"),
  dosa: image("photo-1668236543090-82eba5ee5976"),
  idli: image("photo-1589301760014-d929f3979dbc"),
  chole: image("photo-1626132647523-66f5bf380027"),
  pavBhaji: image("photo-1606491956689-2ea866880c84"),
  roll: image("photo-1626700051175-6818013e1d4f"),
  shake: image("photo-1572490122747-3968b75cc699"),
  juice: image("photo-1600271886742-f049cd451bba"),
  coldDrink: image("photo-1581636625402-29b2a704ef13"),
  water: image("photo-1548839140-29a749e1cf4d"),
  biscuit: image("photo-1499636136210-6f4ee915583e"),
  chips: image("photo-1621939514649-280e2aa2f7a2"),
  chocolate: image("photo-1548907040-4d42faa7a2b5"),
  iceCream: image("photo-1563805042-7684c019e1cb"),
  cake: image("photo-1578985545062-69928b1d9587"),
  bread: image("photo-1509440159596-0249088772ff"),
  milk: image("photo-1550583724-b2692b85b150"),
  egg: image("photo-1525351484163-7529414344d8"),
  atta: image("photo-1627485937980-221c88ac04f9"),
  dal: image("photo-1547592180-85f173990554"),
  oil: image("photo-1474979266404-7eaacbcd87c5"),
  snack: image("photo-1621939514649-280e2aa2f7a2"),
  fruit: image("photo-1610832958506-aa56368176cf"),
  vegetable: image("photo-1540420773420-3366772f4999"),
  grocery: image("photo-1542838132-92c53300491e"),
  dessert: image("photo-1488477181946-6428a0291777"),
  bakery: image("photo-1509440159596-0249088772ff"),
  dairy: image("photo-1550583724-b2692b85b150"),
  meal: image("photo-1547592180-85f173990554"),
  household: image("photo-1542838132-92c53300491e")
};

const keywordPhotos = [
  ["maggi", "instant noodles", "noodles", "noodle", "ramen", "chowmein", "chow mein", "hakka noodles", "noodles cup", "noodles packet", "noodles"],
  ["samosa", "samosa"],
  ["chai", "tea", "masala chai", "green tea", "lemon tea", "tea cup", "tea bag", "chai"],
  ["cold coffee", "coffee", "latte", "cappuccino", "espresso", "iced coffee", "coffee"],
  ["momo", "momos", "dumpling", "dumplings", "momos"],
  ["burger", "cheeseburger", "burger"],
  ["pizza", "pizza slice", "pizza"],
  ["sandwich", "grilled sandwich", "club sandwich", "toastie", "sandwich"],
  ["paratha", "parantha", "aloo paratha", "paneer paratha", "paratha"],
  ["fried rice", "rice", "pulao", "jeera rice", "rice"],
  ["paneer", "paneer tikka", "shahi paneer", "paneer curry", "paneer"],
  ["pasta", "macaroni", "mac and cheese", "pasta"],
  ["fries", "french fries", "potato fries", "fries"],
  ["biryani", "biriyani", "chicken biryani", "veg biryani", "biryani"],
  ["dosa", "masala dosa", "plain dosa", "dosa"],
  ["idli", "idly", "idli sambar", "idli"],
  ["chole bhature", "chola bhatura", "chole", "bhature", "chole"],
  ["pav bhaji", "pavbhaji", "pav bhaji"],
  ["kathi roll", "egg roll", "roll", "wrap", "frankie", "roll"],
  ["milkshake", "shake", "lassi", "mango shake", "milkshake"],
  ["juice", "orange juice", "mango juice", "fruit juice", "juice"],
  ["coke", "coca cola", "pepsi", "cold drink", "soft drink", "soda", "cola", "coldDrink"],
  ["water", "mineral water", "drinking water", "water"],
  ["biscuit", "biscuits", "parle", "parle g", "cookie", "cookies", "biscuit"],
  ["chips", "lays", "kurkure", "namkeen", "potato chips", "chips"],
  ["chocolate", "dairy milk", "silk chocolate", "chocolate"],
  ["ice cream", "icecream", "kulfi", "ice cream"],
  ["cake", "pastry", "cupcake", "muffin", "black forest", "cake"],
  ["bread", "bun", "pav", "white bread", "brown bread", "bread"],
  ["milk", "amul", "curd", "yogurt", "dahi", "buttermilk", "milk"],
  ["egg", "eggs", "omelette", "omelet", "boiled egg", "egg"],
  ["atta", "flour", "wheat flour", "maida", "besan", "atta"],
  ["dal", "daal", "lentils", "pulses", "moong dal", "dal"],
  ["oil", "cooking oil", "sunflower oil", "mustard oil", "olive oil", "oil"],
  ["poha", "poha"],
  ["upma", "upma"],
  ["vada", "medu vada", "vada"],
  ["pakora", "pakoda", "bhajiya", "pakora"],
  ["kachori", "kachori"],
  ["dhokla", "dhokla"],
  ["jalebi", "jalebi"],
  ["gulab jamun", "gulab jamun"],
  ["rasgulla", "rasgulla"],
  ["fruit", "apple", "banana", "mango", "orange", "fruit"],
  ["vegetable", "vegetables", "tomato", "potato", "onion", "vegetable"]
];

const categoryPhotos = [
  [["fruit", "fruits"], foodPhotos.fruit],
  [["vegetable", "vegetables", "produce"], foodPhotos.vegetable],
  [["beverage", "beverages", "drink", "drinks", "tea", "coffee"], foodPhotos.coffee],
  [["bakery", "bread", "baked"], foodPhotos.bakery],
  [["dairy", "milk", "curd"], foodPhotos.dairy],
  [["snack", "snacks", "namkeen"], foodPhotos.snack],
  [["dessert", "sweet", "sweets", "ice cream"], foodPhotos.dessert],
  [["meal", "meals", "food", "canteen", "restaurant", "prepared"], foodPhotos.meal],
  [["household", "grocery", "kirana", "staples", "general"], foodPhotos.household]
];

const resolutionCache = new Map();

function normalize(value) {
  return ` ${String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function findProductPhoto(name) {
  const text = normalize(name);
  for (const [keywords, photoKey] of keywordPhotos) {
    const terms = Array.isArray(keywords) ? keywords : [keywords];
    if (terms.some((keyword) => text.includes(normalize(keyword)))) {
      return foodPhotos[photoKey];
    }
  }
  return null;
}

function getCategoryPhoto(category) {
  const text = normalize(category);
  return categoryPhotos.find(([keywords]) =>
    keywords.some((keyword) => text.includes(normalize(keyword)))
  )?.[1] || foodPhotos.grocery;
}

export function getCuratedFoodImage(name, category) {
  return findProductPhoto(name) || getCategoryPhoto(category);
}

export async function resolveAutoProductImage(name, category) {
  const curatedImage = getCuratedFoodImage(name, category);
  const productImage = findProductPhoto(name);
  if (productImage) return productImage;

  const key = `${String(name || "").trim().toLowerCase()}|${String(category || "").trim().toLowerCase()}`;
  if (resolutionCache.has(key)) return resolutionCache.get(key);

  const resolution = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
      const query = new URLSearchParams({
        search_terms: String(name || "").trim(),
        search_simple: "1",
        action: "process",
        json: "1",
        page_size: "1"
      });
      const response = await fetch(`https://world.openfoodfacts.org/cgi/search.pl?${query}`, {
        signal: controller.signal
      });
      if (response.ok) {
        const result = await response.json();
        const candidate = result.products?.[0]?.image_front_small_url || result.products?.[0]?.image_url;
        if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) {
          return candidate.replace(/^http:\/\//i, "https://");
        }
      }
    } catch {
      return curatedImage;
    } finally {
      clearTimeout(timeout);
    }
    return curatedImage;
  })();
  resolutionCache.set(key, resolution);
  if (resolutionCache.size > 200) resolutionCache.delete(resolutionCache.keys().next().value);
  return resolution;
}
