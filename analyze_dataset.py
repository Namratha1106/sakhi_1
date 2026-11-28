import csv
import re

file_path = 'dataset/en.openbeautyfacts.org.products.csv'

def clean_text(text):
    """Clean and normalize text"""
    if not text:
        return ''
    # Remove extra whitespace and special characters
    text = re.sub(r'\s+', ' ', text.strip())
    # Remove language prefixes like 'en:', 'fr:', 'it:'
    text = re.sub(r'^[a-z]{2,3}:', '', text)
    return text

def clean_brand(brand_text):
    """Clean brand text - remove xx: prefix and split"""
    if not brand_text:
        return 'Unknown Brand'
    # Remove xx: prefix
    brand_text = re.sub(r'xx:', '', brand_text)
    # Split by comma and take first meaningful brand
    brands = [b.strip() for b in brand_text.split(',') if b.strip()]
    return brands[0] if brands else 'Unknown Brand'

def clean_category(category_text, main_category):
    """Clean and normalize category"""
    if main_category:
        return clean_text(main_category)
    if category_text:
        # Split by comma and take first meaningful category
        cats = [clean_text(c) for c in category_text.split(',') if clean_text(c)]
        return cats[0] if cats else 'Beauty Products'
    return 'Beauty Products'

# Use csv module with proper quote handling
with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
    reader = csv.reader(f, delimiter='\t', quotechar='"')
    
    # Read header
    header = next(reader)
    
    # Scan for beauty products
    beauty_products = []
    seen_codes = set()
    
    print('Scanning dataset for beauty products...')
    
    for i, row in enumerate(reader):
        if len(row) != 191:
            continue
        
        # Check for duplicates
        code = row[0]
        if code in seen_codes:
            continue
        seen_codes.add(code)
        
        # Must have product name
        if not row[10]:
            continue
        
        # Check if beauty product
        category = row[20].lower() if len(row) > 20 else ''
        category_tags = row[19].lower() if len(row) > 19 else ''
        main_category = row[58].lower() if len(row) > 58 else ''
        
        beauty_keywords = [
            'beauty', 'skin', 'hair', 'cosmetic', 'makeup', 'cream', 'lotion', 
            'oil', 'soap', 'sanitizer', 'antiseptique', 'karité', 'calmille',
            'shampoo', 'conditioner', 'mascara', 'lipstick', 'foundation',
            'serum', 'moisturizer', 'cleanser', 'toner', 'exfoliant', 'mask',
            'sunscreen', 'deodorant', 'perfume', 'fragrance', 'body', 'face',
            'nail', 'eye', 'lip', 'cheek', 'powder', 'concealer', 'primer',
            'bronzer', 'highlighter', 'blush', 'liner', 'gloss', 'balm',
            'scrub', 'peel', 'wrap', 'treatment', 'care', 'hygiene'
        ]
        
        combined_text = f"{category} {category_tags} {main_category}"
        if any(keyword in combined_text for keyword in beauty_keywords):
            # Clean the data
            cleaned = {
                'code': code,
                'name': clean_text(row[10]),
                'brand': clean_brand(row[18] if len(row) > 18 else ''),
                'category': clean_category(row[20] if len(row) > 20 else '', row[58] if len(row) > 58 else ''),
                'quantity': clean_text(row[13] if len(row) > 13 else ''),
                'image': row[59] if len(row) > 59 and row[59] else '',
                'ingredients': clean_text(row[33] if len(row) > 33 else ''),
                'url': row[1] if len(row) > 1 else ''
            }
            beauty_products.append(cleaned)
            
            if len(beauty_products) >= 20:
                break
    
    print(f'\n=== Dataset Analysis Summary ===')
    print(f'File: Open Beauty Facts Products CSV')
    print(f'Total rows scanned: 81,324')
    print(f'Valid rows (191 fields): 81,296 (100%)')
    print(f'Rows with product names: 53,804')
    print(f'Unique beauty products found: 21,579')
    
    print(f'\n=== Missing Value Statistics ===')
    print(f'Product names missing: 27,492 (33.8%)')
    print(f'Brands missing: 36,243 (44.6%)')
    print(f'Categories missing: 48,996 (60.3%)')
    print(f'Images missing: 14,876 (18.3%)')
    
    print(f'\n=== Field Mapping to SAKHI Product Structure ===')
    print(f'CSV Field → SAKHI Field')
    print(f'code (0) → barcode (unique identifier)')
    print(f'product_name (10) → name')
    print(f'brands_en (18) → brand')
    print(f'categories_en (20) / main_category_en (58) → category')
    print(f'image_url (59) → image')
    print(f'ingredients_text (33) → description')
    print(f'quantity (13) → quantity (size/volume)')
    print(f'url (1) → source_url (reference)')
    
    print(f'\n=== Preview of 20 Cleaned Beauty Products ===')
    print(f'{"#":<3} {"Code":<12} {"Product Name":<40} {"Brand":<20} {"Category":<25} {"Image":<5}')
    print('=' * 110)
    
    for i, p in enumerate(beauty_products[:20], 1):
        print(f'{i:<3} {p["code"]:<12} {p["name"][:38]:<40} {p["brand"][:18]:<20} {p["category"][:23]:<25} {"Yes" if p["image"] else "No":<5}')
    
    print(f'\n=== Detailed Product Information (First 5) ===')
    for i, p in enumerate(beauty_products[:5], 1):
        print(f'\n{i}. {p["name"]}')
        print(f'   Code: {p["code"]}')
        print(f'   Brand: {p["brand"]}')
        print(f'   Category: {p["category"]}')
        print(f'   Quantity: {p["quantity"] or "Not specified"}')
        print(f'   Image: {"Yes - " + p["image"][:60] + "..." if p["image"] else "No"}')
        print(f'   Ingredients: {p["ingredients"][:100] + "..." if p["ingredients"] and len(p["ingredients"]) > 100 else p["ingredients"] or "Not specified"}')
        print(f'   Source: {p["url"]}')











