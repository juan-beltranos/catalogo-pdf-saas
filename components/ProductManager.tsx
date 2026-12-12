import { getProductCategories, categoryFields, categoryCount, hasCategory } from "../helper/productCategories";
import React, { useEffect, useMemo, useState } from "react";
import { PriceAudienceManager } from "./PriceAudienceManager";
import { audienceColumn, audienceProduct, readAudiencePrices, parseAudiencePrice } from "../helper/audiencePrices";
import { Product, PriceAudience } from "../types";
import {
  Plus,
  Trash2,
  Package,
  Image as ImageIcon,
  Edit2,
  X,
  Check,
  Tag,
  GripVertical,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  Search,
  Loader2,
  ChevronDown,
  SlidersHorizontal,
} from "lucide-react";
import { CatalogCurrency, compressImage, formatCurrency } from "../constants";
import { motion, AnimatePresence } from "framer-motion";
import { RichTextEditor } from "./RichTextEditor";
import { getImageUrl } from "@/helper/imageDB";
import { deleteCatalogImage, fetchCatalogAssetBlob, uploadCatalogImage } from "@/services/r2Storage";
import { ProductThumb } from "./ProductThumb";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as XLSX from "xlsx";
import { PlanLimits } from "../lib/plans";

interface ProductManagerProps {
  products: Product[];
  audiences?: PriceAudience[];
  selectedAudienceId?: string;
  onSaveAudience?: (audience: PriceAudience, remove?: boolean) => Promise<boolean>;
  allProductCount?: number;
  plan: PlanLimits;
  currency?: CatalogCurrency;
  headerAction?: React.ReactNode;
  onAdd: (product: Product) => void | Promise<boolean>;
  onRemove: (id: string) => void | Promise<boolean>;
  onRemoveAll: () => void | Promise<boolean>;
  onUpdate: (id: string, updates: Partial<Product>) => void | Promise<boolean>;
  onDownloadPdfAll?: () => void;
  onDownloadPdfByCategory?: (category: string) => void;
  localOnly?: boolean;
}

const PRODUCTS_PER_PAGE = 20;

function SortableCard({
  id,
  children,
}: {
  id: string;
  children: (props: {
    dragListeners: any;
    dragAttributes: any;
    isDragging: boolean;
  }) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      {children({
        dragListeners: listeners,
        dragAttributes: attributes,
        isDragging,
      })}
    </div>
  );
}

// ─── Tipos para importación Excel ────────────────────────────────────────────

type ExcelRow = Record<string, any>;

/**
 * Normaliza un nombre de columna para que Excel acepte headers como:
 * originalPrice, original_price, Precio Anterior, precio-anterior, etc.
 */
const normalizeKey = (key: string) =>
  key
    .toString()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/**
 * Intenta encontrar un valor en una fila buscando por múltiples alias de columna.
 */
const getField = (row: ExcelRow, ...aliases: string[]): any => {
  const normalizedAliases = aliases.map(normalizeKey);

  for (const alias of normalizedAliases) {
    const key = Object.keys(row).find((k) => normalizeKey(k) === alias);
    if (
      key !== undefined &&
      row[key] !== undefined &&
      row[key] !== null &&
      row[key] !== ""
    ) {
      return row[key];
    }
  }

  return undefined;
};

const toStr = (v: any): string =>
  v === undefined || v === null ? "" : String(v).trim();

const firstUrl = (v: any): string => {
  const value = toStr(v);
  if (!value) return "";

  return (
    value
      .split(",")
      .map((url) => url.trim())
      .filter(Boolean)[0] || ""
  );
};

const isBlank = (v: any) =>
  v === undefined || v === null || String(v).trim() === "";

/**
 * Convierte precios/cantidades desde Excel sin romper formatos comunes:
 * 20000, $20.000, 20,000, 20.000,50, 20000.50
 */
const toNum = (v: any): number => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;

  let value = String(v ?? "")
    .trim()
    .replace(/[^\d.,-]/g, "");

  if (!value) return 0;

  const lastDot = value.lastIndexOf(".");
  const lastComma = value.lastIndexOf(",");

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      value = value.replace(/\./g, "").replace(",", ".");
    } else {
      value = value.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    const decimals = value.length - lastComma - 1;
    value = decimals === 3 ? value.replace(/,/g, "") : value.replace(",", ".");
  } else if (lastDot !== -1) {
    const decimals = value.length - lastDot - 1;
    value = decimals === 3 ? value.replace(/\./g, "") : value;
  }

  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const toOptionalNum = (v: any): number | undefined => {
  if (isBlank(v)) return undefined;
  const n = toNum(v);
  return Number.isFinite(n) ? n : undefined;
};

const toBool = (v: any, defaultValue = false): boolean => {
  if (v === undefined || v === null || v === "") return defaultValue;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1;

  const value = toStr(v)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (
    ["1", "true", "si", "s", "yes", "y", "activo", "active", "visible"].includes(
      value
    )
  )
    return true;

  if (
    ["0", "false", "no", "n", "inactivo", "inactive", "oculto", "hidden"].includes(
      value
    )
  )
    return false;

  return defaultValue;
};

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const normalizeHtml = (s: any): string => {
  const str = toStr(s);
  if (!str) return "";
  return /<\/?[a-z][\s\S]*>/i.test(str) ? str : `<p>${str}</p>`;
};

// ─── Componente principal ─────────────────────────────────────────────────────

export const ProductManager: React.FC<ProductManagerProps> = ({
  products,
  allProductCount = products.length,
  audiences = [],
  selectedAudienceId = "",
  onSaveAudience,
  plan,
  currency = 'COP',
  headerAction,
  onAdd,
  onRemove,
  onRemoveAll,
  onUpdate,
  onDownloadPdfAll,
  onDownloadPdfByCategory,
  localOnly = false,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    name: "",
    sku: "",
    price: "",
    audiencePrices: {} as Record<string, string>,
    audienceOriginalPrices: {} as Record<string, string>,
    originalPrice: "",
    description: "",
    quantity: "",
    image: "",
    imageId: "",
    category: "",
    categories: [] as string[],
    featured: false,
    hidden: false,
  });

  const [imagePreview, setImagePreview] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [isRemovingAll, setIsRemovingAll] = useState(false);
  const isSavingRef = React.useRef(false);
  const editPreviewObjectUrlRef = React.useRef<string | null>(null);
  const formRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => () => {
    if (editPreviewObjectUrlRef.current) {
      URL.revokeObjectURL(editPreviewObjectUrlRef.current);
    }
  }, []);
  const [categoryMode, setCategoryMode] = useState<"select" | "new">("select");
  const [newCategory, setNewCategory] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("__ALL__");
  const [isRenamingCategory, setIsRenamingCategory] = useState(false);
  const [renameCategoryValue, setRenameCategoryValue] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  const [currentPage, setCurrentPage] = useState(1);
  const [showAllForOrdering, setShowAllForOrdering] = useState(false);

  const [excelPreview, setExcelPreview] = useState<{
    rows: ExcelRow[];
    mapped: Product[];
    fileName: string;
  } | null>(null);

  const [importingExcel, setImportingExcel] = useState(false);
  const [excelImportProgress, setExcelImportProgress] = useState({
    completed: 0,
    total: 0,
    currentProduct: "",
  });
  const [excelImportStatus, setExcelImportStatus] = useState<
    "idle" | "importing" | "success" | "error"
  >("idle");
  const [excelImportError, setExcelImportError] = useState("");
  const excelInputRef = React.useRef<HTMLInputElement | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const categories = useMemo(() => {
    const map = new Map<string, string>();

    for (const p of products) {
      for (const raw of getProductCategories(p)) {
        const key = raw.toLowerCase();
        if (!map.has(key)) map.set(key, raw);
      }
    }

    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const handleAutoOrganizeByCategory = async () => {
    if (!products.length) return;

    const confirmed = window.confirm(
      "¿Organizar todos los productos por categoría?\n\nLos productos se reordenarán agrupando las categorías alfabéticamente. Esta acción se puede deshacer volviendo a ordenar manualmente."
    );
    if (!confirmed) return;

    // Agrupar productos por categoría
    const groups = new Map<string, Product[]>();
    const noCategory: Product[] = [];

    for (const p of products) {
      const cat = getProductCategories(p)[0] || "";
      if (!cat) {
        noCategory.push(p);
      } else {
        if (!groups.has(cat)) groups.set(cat, []);
        groups.get(cat)!.push(p);
      }
    }

    const sortedCategories = Array.from(groups.keys()).sort((a, b) =>
      a.localeCompare(b, "es", { sensitivity: "base" })
    );

    let orderIndex = 0;

    for (const cat of sortedCategories) {
      const group = groups.get(cat)!;
      const sorted = [...group].sort((a, b) => {
        const ao = typeof a.order === "number" ? a.order : Number(a.id);
        const bo = typeof b.order === "number" ? b.order : Number(b.id);
        return ao - bo;
      });
      for (const p of sorted) {
        if (await onUpdate(p.id, { order: orderIndex }) === false) {
          window.alert("No se pudo organizar todo el catálogo. Revisa el mensaje de sincronización.");
          return;
        }
        orderIndex++;
      }
    }

    for (const p of noCategory) {
      if (await onUpdate(p.id, { order: orderIndex }) === false) {
        window.alert("No se pudo organizar todo el catálogo. Revisa el mensaje de sincronización.");
        return;
      }
      orderIndex++;
    }

    setCategoryFilter("__ALL__");
    setCurrentPage(1);
  };

  const displayProducts = useMemo(() => products.map(product => audienceProduct(product, selectedAudienceId)), [products, selectedAudienceId]);

  const filteredProducts = useMemo(() => {
    const query = searchTerm
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    if (query) {
      return displayProducts.filter((p) => {
        const name = (p.name || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        const sku = ((p as any).sku || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        const category = getProductCategories(p).join(" ")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        const description = (p.description || "")
          .replace(/<[^>]*>/g, " ")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        const price = String(p.price || "");

        return (
          name.includes(query) ||
          sku.includes(query) ||
          category.includes(query) ||
          description.includes(query) ||
          price.includes(query)
        );
      });
    }

    if (categoryFilter === "__ALL__") return displayProducts;

    return displayProducts.filter((p) => hasCategory(p, categoryFilter));
  }, [displayProducts, categoryFilter, searchTerm]);

  const orderedProducts = useMemo(() => {
    const arr = [...filteredProducts];

    arr.sort((a, b) => {
      const ao = typeof a.order === "number" ? a.order : Number(a.id);
      const bo = typeof b.order === "number" ? b.order : Number(b.id);
      return ao - bo;
    });

    return arr;
  }, [filteredProducts]);

  const totalProducts = orderedProducts.length;
  const totalPages = Math.max(1, Math.ceil(totalProducts / PRODUCTS_PER_PAGE));

  const safeCurrentPage = Math.min(currentPage, totalPages);
  const pageStart = (safeCurrentPage - 1) * PRODUCTS_PER_PAGE;
  const pageEnd = pageStart + PRODUCTS_PER_PAGE;

  const paginatedProducts = useMemo(() => {
    return orderedProducts.slice(pageStart, pageEnd);
  }, [orderedProducts, pageStart, pageEnd]);

  const displayedProducts = showAllForOrdering
    ? orderedProducts
    : paginatedProducts;

  useEffect(() => {
    setCurrentPage(1);
  }, [categoryFilter, searchTerm]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const goToPage = (page: number) => {
    const nextPage = Math.min(Math.max(page, 1), totalPages);
    setCurrentPage(nextPage);
  };

  const persistOrder = async (previousIds: string[], nextIds: string[]) => {
    for (const [index, id] of nextIds.entries()) {
      if (previousIds[index] !== id) {
        if (await onUpdate(id, { order: index }) === false) {
          window.alert("No se pudo guardar el orden completo. Revisa el mensaje de sincronización.");
          return;
        }
      }
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const ids = orderedProducts.map((p) => p.id);
    const oldIndex = ids.indexOf(String(active.id));
    if (oldIndex === -1) return;

    const newIndex = ids.indexOf(String(over.id));

    if (newIndex === -1) return;

    const newIds = arrayMove(ids, oldIndex, newIndex);
    persistOrder(ids, newIds);
  };

  const resetForm = () => {
    if (editPreviewObjectUrlRef.current) {
      URL.revokeObjectURL(editPreviewObjectUrlRef.current);
      editPreviewObjectUrlRef.current = null;
    }
    setFormData({
      name: "",
      sku: "",
      price: "",
      audiencePrices: {} as Record<string, string>,
      audienceOriginalPrices: {} as Record<string, string>,
      originalPrice: "",
      quantity: "",
      description: "",
      image: "",
      imageId: "",
      category: "",
      categories: [] as string[],
      featured: false,
      hidden: false,
    });

    setCategoryMode("select");
    setNewCategory("");
    setIsAdding(false);
    setEditingId(null);
    setImagePreview("");
  };

  const handleOpenEdit = async (displayProduct: Product) => {
    const product = products.find(item => item.id === displayProduct.id) || displayProduct;
    setFormData({
      audienceOriginalPrices: Object.fromEntries(Object.entries(product.audienceOriginalPrices || {}).map(([id, price]) => [id, String(price)])),
      audiencePrices: Object.fromEntries(Object.entries(product.audiencePrices || {}).map(([id, price]) => [id, String(price)])),
      name: product.name,
      sku: ((product as any).sku || "").toString(),
      price: product.price.toString(),
      originalPrice:
        typeof (product as any).originalPrice === "number" &&
          (product as any).originalPrice > 0
          ? String((product as any).originalPrice)
          : "",
      quantity:
        product.quantity === undefined || product.quantity === null
          ? ""
          : String(product.quantity),
      description: product.description,
      image: product.image || "",
      imageId: product.imageId || "",
      category: getProductCategories(product)[0] || "",
      categories: getProductCategories(product),
      featured: !!product.featured,
      hidden: !!product.hidden,
    });

    setCategoryMode("select");
    setNewCategory("");
    setEditingId(product.id);
    setIsAdding(false);

    if (product.image) {
      setImagePreview(product.image);
    } else if (product.imageId) {
      const url = await getImageUrl(product.imageId);
      if (editPreviewObjectUrlRef.current) {
        URL.revokeObjectURL(editPreviewObjectUrlRef.current);
      }
      editPreviewObjectUrlRef.current = url;
      setImagePreview(url || "");
    } else {
      setImagePreview("");
    }

    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  };

  const getDiscountPercent = (price: number, originalPrice?: number) => {
    if (
      typeof originalPrice !== "number" ||
      !Number.isFinite(originalPrice) ||
      originalPrice <= 0 ||
      originalPrice <= price
    ) {
      return null;
    }

    return Math.round(((originalPrice - price) / originalPrice) * 100);
  };

  const handleSave = async () => {
    if (isSavingRef.current || !formData.name || !formData.price) return;

    isSavingRef.current = true;
    setIsSaving(true);

    try {

    if (!editingId && plan.products !== null && products.length >= plan.products) {
      window.alert(`Tu plan ${plan.name} admite hasta ${plan.products} productos.`); return;
    }
    const selectedCategories = getProductCategories({ categories: [...formData.categories, ...(categoryMode === "new" ? [newCategory] : [])] });
    if (plan.categories !== null && categoryCount([...products.filter((p) => p.id !== editingId), { categories: selectedCategories }]) > plan.categories) {
      window.alert(`Tu plan ${plan.name} admite hasta ${plan.categories} categorías.`); return;
    }
    if (formData.image && plan.images !== null && products.filter((p) => p.id !== editingId && !!p.image).length >= plan.images) {
      window.alert(`Tu plan ${plan.name} admite hasta ${plan.images} productos con imagen.`); return;
    }

    const targetId = editingId || crypto.randomUUID();
    const previousProduct = editingId
      ? products.find((product) => product.id === editingId)
      : undefined;
    let persistedImage = formData.image;
    let persistedImageId = formData.imageId;

    // Commit the Blob first. A product must never point at data that has not
    // completed its IndexedDB transaction.
    if (formData.image.startsWith("data:image") && !localOnly) {
      try {
        const asset = await uploadCatalogImage(formData.image, "product");
        persistedImage = asset.url;
        persistedImageId = asset.key;
      } catch (error) {
        console.error("Could not persist product image", error);
        window.alert("No fue posible guardar la imagen de forma segura. El producto no se modificó.");
        return;
      }
    } else if (formData.image.startsWith("blob:")) {
      // A Blob URL belongs to an old browser session and is never durable data.
      persistedImage = "";
      persistedImageId = "";
    }

    const categoryFinal = categoryFields(selectedCategories);

    const price = parseFloat(formData.price) || 0;
    const parsedOriginalPrice = parseFloat(formData.originalPrice);

    const originalPrice =
      formData.originalPrice.trim() === ""
        ? undefined
        : parsedOriginalPrice > price
          ? parsedOriginalPrice
          : undefined;

    const audiencePrices: Record<string, number> = {};
    for (const audience of audiences) {
      const raw = formData.audiencePrices[audience.id];
      if (raw == null || raw.trim() === "") continue;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0) { window.alert(`Precio inválido para ${audience.name}.`); return; }
      audiencePrices[audience.id] = amount;
    }
    const audienceOriginalPrices: Record<string, number> = {};
    for (const audience of audiences) {
      const raw = formData.audienceOriginalPrices[audience.id];
      if (raw == null || raw.trim() === "") continue;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0 || amount <= (audiencePrices[audience.id] ?? price)) {
        window.alert('El precio anterior de ' + audience.name + ' debe ser mayor que su precio de venta.'); return;
      }
      audienceOriginalPrices[audience.id] = amount;
    }
    const productData = {
      audienceOriginalPrices,
      audiencePrices,
      name: formData.name,
      sku: formData.sku.trim(),
      price,
      originalPrice,
      quantity:
        formData.quantity.trim() === ""
          ? undefined
          : Math.max(0, parseInt(formData.quantity, 10) || 0),
      description: formData.description,
      image: persistedImage,
      imageId: persistedImageId,
      imageUnavailable: formData.image.startsWith("blob:"),
      ...categoryFinal,
      featured: formData.featured,
      hidden: formData.hidden,
    } as Partial<Product> & { sku?: string };

    if (editingId) {
      const saved = await onUpdate(editingId, productData as Partial<Product>);
      if (saved === false) {
        if (!localOnly && persistedImageId && persistedImageId !== previousProduct?.imageId) void deleteCatalogImage(persistedImageId).catch(console.warn);
        window.alert("No fue posible actualizar el producto. Revisa el mensaje de sincronización.");
        return;
      }
    } else {
      const saved = await onAdd({
        id: targetId,
        name: productData.name as string,
        sku: productData.sku || "",
        price: productData.price as number,
        audiencePrices: productData.audiencePrices,
        audienceOriginalPrices: productData.audienceOriginalPrices,
        originalPrice: productData.originalPrice as number | undefined,
        quantity: productData.quantity,
        description: productData.description as string,
        image: productData.image as string,
        imageId: productData.imageId as string,
        category: productData.category as string,
        categories: productData.categories,
        order: products.length,
        featured: !!productData.featured,
        hidden: !!productData.hidden,
      } as Product);
      if (saved === false) {
        if (!localOnly && persistedImageId) void deleteCatalogImage(persistedImageId).catch(console.warn);
        window.alert("No fue posible crear el producto. Revisa el mensaje de sincronización.");
        return;
      }
    }

    if (
      previousProduct?.imageId &&
      previousProduct.imageId !== persistedImageId
    ) {
      if (!localOnly) void deleteCatalogImage(previousProduct.imageId).catch(console.warn);
    }

    resetForm();
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const base64 = await compressImage(file, {
        maxWidth: 1200,
        maxHeight: 1200,
        quality: 0.8,
        format: "image/webp",
      });
      if (editPreviewObjectUrlRef.current) {
        URL.revokeObjectURL(editPreviewObjectUrlRef.current);
        editPreviewObjectUrlRef.current = null;
      }
      setFormData((prev) => ({ ...prev, image: base64, imageId: "" }));
      setImagePreview(base64);
    } catch (err) {
      console.error("Error processing product image", err);
    }
  };

  // ─── IMPORTAR EXCEL ────────────────────────────────────────────────────────

  const mapExcelRow = (row: ExcelRow, index: number): Product | null => {
    const existing = products.find(p => p.id === toStr(getField(row, "id", "product_id", "producto_id", "id_producto")))
      || products.find(p => !!p.sku && p.sku.toLowerCase() === toStr(getField(row, "sku", "codigo_sku", "codigo")).toLowerCase());
    const name = toStr(getField(row, "nombre", "name", "producto", "title", "articulo", "item")) || existing?.name || "";

    if (!name) return null;

    const sku = toStr(
      getField(
        row,
        "sku",
        "codigo_sku",
        "codigo",
        "codigo_producto",
        "cod_sku",
        "code",
        "product_code",
        "referencia",
        "ref"
      )
    );

    const idRaw = getField(
      row,
      "id",
      "product_id",
      "producto_id",
      "id_producto"
    );

    const price = toNum(
      getField(row, "precio", "price", "valor", "costo", "cost", "precio_actual")
    );

    const rawOriginal = getField(
      row,
      "precio_anterior",
      "precio_viejo",
      "old_price",
      "oldPrice",
      "original_price",
      "originalPrice",
      "compare_at_price",
      "compareAtPrice",
      "precio_original",
      "precio_tachado",
      "precio_base"
    );

    const originalPriceNum = toOptionalNum(rawOriginal);

    const originalPrice =
      typeof originalPriceNum === "number" && originalPriceNum > 0
        ? originalPriceNum
        : undefined;

    const description = normalizeHtml(
      getField(row, "descripcion", "description", "detalle", "detail", "info")
    );

    const category = toStr(
      getField(
        row,
        "categorias",
        "categories",
        "categoria",
        "category",
        "tipo",
        "type",
        "grupo",
        "group",
        "seccion",
        "section"
      )
    );

    const quantityRaw = getField(
      row,
      "cantidad",
      "quantity",
      "stock",
      "inventario",
      "inventory",
      "existencias"
    );

    const quantity =
      quantityRaw !== undefined ? Math.max(0, Math.trunc(toNum(quantityRaw))) : undefined;

    const image = firstUrl(
      getField(
        row,
        "imagenes_urls",
        "imagenes_url",
        "imagenes",
        "imagen_urls",
        "imagen_url",
        "imagen",
        "image",
        "foto",
        "photo",
        "url_imagen",
        "image_url",
        "imageUrl",
        "url",
        "picture",
        "thumbnail"
      )
    );

    const imageId = toStr(
      getField(
        row,
        "image_id",
        "imageId",
        "id_imagen",
        "imagen_id",
        "cloudinary_id",
        "public_id"
      )
    );

    const orderRaw = getField(
      row,
      "orden",
      "order",
      "posicion",
      "position",
      "sort_order"
    );

    const orderNum = toOptionalNum(orderRaw);

    const featuredRaw = getField(row, "destacado", "featured", "star", "especial");
    const hiddenRaw = getField(row, "oculto", "hidden", "inactivo", "inactive");

    const parsed: Product = {
      id:
        existing?.id || toStr(idRaw) ||
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${index}`),
      sku,
      name,
      price,
      audiencePrices: readAudiencePrices(row, audiences, parseAudiencePrice),
      originalPrice,
      description,
      ...categoryFields(category.split(";")),
      quantity,
      image,
      imageId,
      order: typeof orderNum === "number" ? orderNum : products.length + index,
      featured: toBool(featuredRaw, false),
      hidden: toBool(hiddenRaw, false),
    } as Product;
    if (!existing) return parsed;
    // Price-only spreadsheets must not erase product details or the base price.
    const aliases: Partial<Record<keyof Product, string[]>> = {
      name: ["nombre", "name", "producto", "title", "articulo", "item"], sku: ["sku", "codigo_sku", "codigo", "codigo_producto", "code", "referencia", "ref"],
      price: ["precio", "price", "valor", "costo", "cost", "precio_actual"], originalPrice: ["precio_anterior", "original_price", "originalPrice", "old_price"],
      description: ["descripcion", "description", "detalle", "detail", "info"], category: ["categorias", "categories", "categoria", "category", "tipo", "grupo", "seccion"],
      quantity: ["cantidad", "quantity", "stock", "inventario", "existencias"], image: ["imagenes_urls", "imagenes_url", "imagenes", "imagen_url", "imagen", "image", "foto", "image_url", "url"],
      imageId: ["image_id", "imageId", "id_imagen", "imagen_id"], order: ["orden", "order", "posicion", "position", "sort_order"], featured: ["destacado", "featured", "star", "especial"], hidden: ["oculto", "hidden", "inactivo", "inactive"],
    };
    for (const [field, keys] of Object.entries(aliases)) {
      if (getField(row, ...keys) === undefined) {
        (parsed as any)[field] = (existing as any)[field];
        if (field === "category") parsed.categories = existing.categories;
      }
    }
    return parsed;
  };


  const handleExportExcel = () => {
    const sortedProducts = [...products].sort((a, b) => {
      const ao = typeof a.order === "number" ? a.order : Number(a.id);
      const bo = typeof b.order === "number" ? b.order : Number(b.id);
      return ao - bo;
    });

    const rows = sortedProducts.map((p, index) => ({
      id: p.id || "",
      sku: ((p as any).sku || "").toString().trim(),
      nombre: p.name || "",
      precio: typeof p.price === "number" ? p.price : toNum((p as any).price),
      precio_anterior:
        typeof (p as any).originalPrice === "number" &&
          Number.isFinite((p as any).originalPrice)
          ? (p as any).originalPrice
          : "",
      descripcion: p.description || "",
      categoria: getProductCategories(p).join("; "),
      cantidad:
        p.quantity === undefined || p.quantity === null
          ? 0
          : Number(p.quantity) || 0,
      imagenes_urls: p.image || "",
      imageId: p.imageId || "",
      orden: typeof p.order === "number" ? p.order : index,
      destacado: p.featured ? "si" : "no",
      oculto: p.hidden ? "si" : "no",
      ...Object.fromEntries(audiences.map(a => [audienceColumn(a.name), p.audiencePrices?.[a.id] ?? ""])),
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows, {
      header: [
        "id",
        "sku",
        "nombre",
        "precio",
        "precio_anterior",
        "descripcion",
        "categoria",
        "cantidad",
        "imagenes_urls",
        "imageId",
        "orden",
        "destacado",
        "oculto",
        ...audiences.map(a => audienceColumn(a.name)),
      ],
    });

    worksheet["!cols"] = [
      { wch: 18 },
      { wch: 18 },
      { wch: 34 },
      { wch: 14 },
      { wch: 18 },
      { wch: 50 },
      { wch: 24 },
      { wch: 12 },
      { wch: 60 },
      { wch: 24 },
      { wch: 10 },
      { wch: 12 },
      { wch: 10 },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Productos");

    const date = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `productos-${date}.xlsx`);
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (excelInputRef.current) excelInputRef.current.value = "";

    try {
      if (file.size > 10 * 1024 * 1024) {
        alert("El archivo supera el límite de 10 MB.");
        return;
      }
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });

      const sheetName = wb.SheetNames[0];
      const sheet = wb.Sheets[sheetName];

      const rows: ExcelRow[] = XLSX.utils.sheet_to_json(sheet, {
        defval: "",
        raw: false,
      });

      if (!rows.length) {
        alert("El archivo está vacío o no tiene datos en la primera hoja.");
        return;
      }

      if (rows.length > 5000) {
        alert("Por seguridad, cada importación admite hasta 5.000 filas.");
        return;
      }

      const unknownColumns = Object.keys(rows[0]).filter(key => /^publico_/i.test(key) && !audiences.some(a => audienceColumn(a.name) === audienceColumn(key.replace(/^publico_/i, ""))));
      if (unknownColumns.length) throw new Error(`Crea primero los públicos de estas columnas: ${unknownColumns.join(", ")}`);
      const mapped = rows
        .map((row, i) => mapExcelRow(row, i))
        .filter((p): p is Product => p !== null && !!p.name);

      if (!mapped.length) {
        alert(
          "No se encontraron productos válidos.\n\nAsegúrate de que el Excel tenga una columna llamada 'nombre' o 'name'."
        );
        return;
      }

      setExcelImportStatus("idle");
      setExcelImportError("");
      setExcelImportProgress({ completed: 0, total: mapped.length, currentProduct: "" });
      setExcelPreview({ rows, mapped, fileName: file.name });
    } catch (err) {
      console.error("Error leyendo Excel:", err);
      alert((err instanceof Error ? err.message + "\n" : "") + "No se pudo leer el archivo. Asegúrate de que sea un .xlsx o .xls válido.");
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!excelPreview) return;
    if (!plan.excel) { window.alert("La importación por Excel está disponible en Premium."); return; }

    setImportingExcel(true);
    setExcelImportStatus("importing");
    setExcelImportError("");
    setExcelImportProgress({
      completed: 0,
      total: excelPreview.mapped.length,
      currentProduct: excelPreview.mapped[0]?.name || "",
    });

    try {
      let importedCount = 0;
      const workingProducts = [...products];
      const productsWithoutImportedImages: string[] = [];

      const prepareImportedProduct = async (product: Product) => {
        const image = (product.image || "").trim();
        if (!/^https?:\/\//i.test(image)) {
          return { product, uploadedImageKey: "", imageImportFailed: false };
        }

        let dataUrl: string;
        try {
          const blob = await fetchCatalogAssetBlob(image);
          if (blob.type && !blob.type.startsWith("image/")) {
            throw new Error("La URL no devolvió una imagen válida.");
          }
          dataUrl = await blobToDataUrl(blob);
        } catch (error) {
          console.warn(`No fue posible importar la imagen de "${product.name}".`, error);
          return {
            product: { ...product, image: "", imageId: "", imageUnavailable: true },
            uploadedImageKey: "",
            imageImportFailed: true,
          };
        }

        const asset = localOnly ? { url: dataUrl, key: "" } : await uploadCatalogImage(dataUrl, "product");
        return {
          product: { ...product, image: asset.url, imageId: asset.key },
          uploadedImageKey: asset.key,
          imageImportFailed: false,
        };
      };

      for (const [index, p] of excelPreview.mapped.entries()) {
        setExcelImportProgress((progress) => ({
          ...progress,
          currentProduct: p.name,
        }));
        const importedSku = (p.sku || "").trim().toLowerCase();
        const importedName = (p.name || "").trim().toLowerCase();
        const importedCategory = (p.category || "").trim().toLowerCase();
        const existingProduct = workingProducts.find((existing) => {
          if (String(existing.id) === String(p.id)) return true;
          const existingSku = (existing.sku || "").trim().toLowerCase();
          if (importedSku && existingSku && importedSku === existingSku) return true;
          return (
            importedName !== "" &&
            (existing.name || "").trim().toLowerCase() === importedName &&
            (existing.category || "").trim().toLowerCase() === importedCategory
          );
        });
        const { product: preparedProduct, uploadedImageKey, imageImportFailed } =
          existingProduct && p.image === existingProduct.image
            ? { product: p, uploadedImageKey: "", imageImportFailed: false }
            : await prepareImportedProduct(p);
        if (imageImportFailed) productsWithoutImportedImages.push(p.name);

        if (existingProduct) {
          const { id, ...updates } = preparedProduct as Product;
          if (imageImportFailed) {
            delete updates.image;
            delete updates.imageId;
            delete updates.imageUnavailable;
          }

          const saved = await onUpdate(existingProduct.id, {
            ...updates,
            audiencePrices: { ...existingProduct.audiencePrices, ...updates.audiencePrices },
            order:
              typeof updates.order === "number"
                ? updates.order
                : existingProduct.order,
          } as Partial<Product>);
          if (saved === false) {
            if (uploadedImageKey) void deleteCatalogImage(uploadedImageKey).catch(console.warn);
            throw new Error(`No se pudo guardar "${p.name}". La importación se detuvo.`);
          }
        } else {
          const saved = await onAdd({
            ...preparedProduct,
            id:
              typeof crypto !== "undefined" && "randomUUID" in crypto
                ? crypto.randomUUID()
                : `${Date.now()}-${index}`,
            order:
              typeof preparedProduct.order === "number" ? preparedProduct.order : products.length + importedCount,
          });
          if (saved === false) {
            if (uploadedImageKey) void deleteCatalogImage(uploadedImageKey).catch(console.warn);
            throw new Error(`No se pudo guardar "${p.name}". La importación se detuvo.`);
          }
          importedCount += 1;
        }

        const applied = { ...preparedProduct, id: existingProduct?.id || preparedProduct.id, audiencePrices: { ...existingProduct?.audiencePrices, ...preparedProduct.audiencePrices } };
        if (existingProduct) workingProducts[workingProducts.indexOf(existingProduct)] = applied;
        setExcelImportProgress({
          completed: index + 1,
          total: excelPreview.mapped.length,
          currentProduct: p.name,
        });
      }

      setExcelImportStatus("success");
      setCurrentPage(totalPages);
      await new Promise((resolve) => window.setTimeout(resolve, 650));
      setExcelPreview(null);
      if (productsWithoutImportedImages.length) {
        const shownNames = productsWithoutImportedImages.slice(0, 5);
        const remainingCount = productsWithoutImportedImages.length - shownNames.length;
        window.alert(
          `Se importaron los productos, pero no se pudieron copiar las imágenes de ${productsWithoutImportedImages.length} producto(s). Revisa que las URL sean válidas y permitan descargar la imagen.\n\n${shownNames.join("\n")}${remainingCount > 0 ? `\nY ${remainingCount} más.` : ""}`
        );
      }
    } catch (error) {
      console.error("Error importando Excel:", error);
      const message = error instanceof Error ? error.message : "No se pudo importar el Excel.";
      setExcelImportStatus("error");
      setExcelImportError(message);
    } finally {
      setImportingExcel(false);
    }
  };

  // ─── JSON import existente ───────────────────────────────────────────────

  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  type ImportItem = {
    id?: string;
    sku?: string;
    name?: string;
    price?: number | string;
    originalPrice?: number | string;
    oldPrice?: number | string;
    compareAtPrice?: number | string;
    description?: string;
    image?: string;
    imageId?: string;
    category?: string;
    categories?: string[];
    quantity?: number;
    featured?: boolean;
    hidden?: boolean;
  };

  const handleImportJsonFile = async (file: File) => {
    const text = await file.text();

    let parsed: any;

    try {
      parsed = JSON.parse(text);
    } catch {
      alert("El archivo no es un JSON válido.");
      return;
    }

    const items: ImportItem[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.products)
        ? parsed.products
        : [];

    if (!items.length) {
      alert("No encontré productos. El JSON debe ser un array o tener { products: [] }");
      return;
    }

    const baseOrder = products.length;

    const sorted = [...items].sort((a, b) => {
      const an = (a.name ?? "")
        .toString()
        .trim()
        .toLocaleLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

      const bn = (b.name ?? "")
        .toString()
        .trim()
        .toLocaleLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

      return an.localeCompare(bn, "es");
    });

    for (const [idx, it] of sorted.entries()) {
      const name = (it.name ?? "").toString().trim();
      if (!name) continue;

      const priceNum =
        typeof it.price === "number"
          ? it.price
          : Number(String(it.price ?? "").replace(/[^\d.]/g, "")) || 0;

      const importedOriginalRaw =
        it.originalPrice ?? it.oldPrice ?? it.compareAtPrice;

      const importedOriginalPrice =
        typeof importedOriginalRaw === "number"
          ? importedOriginalRaw
          : Number(String(importedOriginalRaw ?? "").replace(/[^\d.]/g, "")) ||
          undefined;

      const normalizedOriginalPrice =
        typeof importedOriginalPrice === "number" &&
          importedOriginalPrice > priceNum
          ? importedOriginalPrice
          : undefined;

      const id =
        (it.id && String(it.id)) ||
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${idx}`);

      const saved = await onAdd({
        id,
        sku: (it.sku ?? "").toString().trim(),
        name,
        price: priceNum,
        originalPrice: normalizedOriginalPrice,
        quantity: Number.isFinite(it.quantity as any) ? Number(it.quantity) : undefined,
        description: normalizeHtml(it.description),
        image: firstUrl(it.image),
        imageId: (it.imageId ?? "").toString().trim(),
        ...categoryFields(getProductCategories(it)),
        order: baseOrder + idx,
        featured: !!it.featured,
        hidden: !!it.hidden,
      } as Product);
      if (saved === false) {
        window.alert(`No se pudo importar "${name}". La importación se detuvo; revisa el mensaje de sincronización.`);
        return;
      }
    }

    if (importInputRef.current) importInputRef.current.value = "";
    setCurrentPage(totalPages);
  };

  const handleRenameCategory = async () => {
    const oldName = (formData.category || "").trim();
    const newName = renameCategoryValue.trim();

    if (!oldName || !newName) return;

    if (oldName.toLowerCase() === newName.toLowerCase()) {
      setIsRenamingCategory(false);
      setRenameCategoryValue("");
      return;
    }

    const exists = categories.some(
      (c) =>
        c.trim().toLowerCase() === newName.toLowerCase() &&
        c.trim().toLowerCase() !== oldName.toLowerCase()
    );

    if (exists) {
      alert("Ya existe una categoría con ese nombre.");
      return;
    }

    for (const p of products) {
      if (hasCategory(p, oldName)) {
        if (await onUpdate(p.id, categoryFields(getProductCategories(p).map((c) => c.toLowerCase() === oldName.toLowerCase() ? newName : c))) === false) {
          window.alert("No se pudo renombrar la categoría en todos los productos. Revisa el mensaje de sincronización.");
          return;
        }
      }
    }

    setFormData((prev) => ({ ...prev, category: newName, categories: prev.categories.map((c) => c.toLowerCase() === oldName.toLowerCase() ? newName : c) }));

    if (categoryFilter.trim().toLowerCase() === oldName.toLowerCase()) {
      setCategoryFilter(newName);
    }

    setIsRenamingCategory(false);
    setRenameCategoryValue("");
  };

  const handleDeleteCurrentCategory = async () => {
    const currentCategory = (formData.category || "").trim();
    if (!currentCategory) return;

    const confirmed = window.confirm(
      `¿Eliminar la categoría "${currentCategory}"?\n\nLos productos no se borrarán. Se quitará esta categoría y conservarán las demás.`
    );

    if (!confirmed) return;

    for (const p of products) {
      if (hasCategory(p, currentCategory)) {
        if (await onUpdate(p.id, categoryFields(getProductCategories(p).filter((c) => c.toLowerCase() !== currentCategory.toLowerCase()))) === false) {
          window.alert("No se pudo quitar la categoría de todos los productos. Revisa el mensaje de sincronización.");
          return;
        }
      }
    }

    if (categoryFilter.trim().toLowerCase() === currentCategory.toLowerCase()) {
      setCategoryFilter("__ALL__");
    }

    setFormData((prev) => ({ ...prev, category: "", categories: prev.categories.filter((c) => c.toLowerCase() !== currentCategory.toLowerCase()) }));
    setIsRenamingCategory(false);
    setRenameCategoryValue("");
  };

  const previewPrice = parseFloat(formData.price) || 0;
  const previewOriginalPrice = parseFloat(formData.originalPrice);

  const previewDiscount = getDiscountPercent(
    previewPrice,
    formData.originalPrice.trim() === "" ? undefined : previewOriginalPrice
  );

  const isEditing = editingId !== null;

  const renderPagination = () => {
    if (showAllForOrdering || totalProducts <= PRODUCTS_PER_PAGE) return null;

    const visiblePages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
      (page) =>
        page === 1 ||
        page === totalPages ||
        Math.abs(page - safeCurrentPage) <= 1
    );

    return (
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-100 rounded-2xl px-4 py-3">
        <p className="text-xs text-slate-500">
          Mostrando{" "}
          <span className="font-semibold text-slate-800">
            {totalProducts === 0 ? 0 : pageStart + 1}
          </span>{" "}
          -{" "}
          <span className="font-semibold text-slate-800">
            {Math.min(pageEnd, totalProducts)}
          </span>{" "}
          de{" "}
          <span className="font-semibold text-slate-800">{totalProducts}</span>{" "}
          productos
        </p>

        <div className="flex items-center justify-between gap-1 sm:justify-start">
          <button
            type="button"
            onClick={() => goToPage(safeCurrentPage - 1)}
            aria-label="Página anterior"
            disabled={safeCurrentPage === 1}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Anterior</span>
          </button>

          <span className="text-sm font-medium text-slate-600 sm:hidden">Página {safeCurrentPage} de {totalPages}</span>
          {visiblePages.map((page, index) => {
            const previousPage = visiblePages[index - 1];
            const showDots = previousPage && page - previousPage > 1;

            return (
              <React.Fragment key={page}>
                {showDots && (
                  <span className="hidden px-2 text-slate-300 text-sm sm:inline">...</span>
                )}

                <button
                  type="button"
                  onClick={() => goToPage(page)}
                  aria-label={`Página ${page}`}
                  aria-current={page === safeCurrentPage ? "page" : undefined}
                  className={`hidden sm:inline-flex items-center justify-center h-11 min-w-11 px-3 rounded-xl text-sm border transition ${page === safeCurrentPage
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                    }`}
                >
                  {page}
                </button>
              </React.Fragment>
            );
          })}

          <button
            type="button"
            onClick={() => goToPage(safeCurrentPage + 1)}
            aria-label="Página siguiente"
            disabled={safeCurrentPage === totalPages}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <span className="hidden sm:inline">Siguiente</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-w-0 space-y-4 mb-24">
      {/* <p className="text-xs text-slate-500">Excel: descarga la plantilla desde «Exportar Excel». Las columnas publico_nombre crean o actualizan precios; una celda vacía conserva el precio existente. Quita un precio desde el formulario del producto.</p> */}
      {/* Header */}
      <div className="mb-2 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold flex items-center gap-2 leading-tight">
            <Package className="w-5 h-5 text-blue-600 flex-shrink-0" />
            <span>Tus productos</span>
          </h2>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => {
                if (isAdding || isEditing) resetForm();
                else if (plan.products !== null && products.length >= plan.products) window.alert(`Alcanzaste el límite de ${plan.products} productos del plan ${plan.name}.`);
                else setIsAdding(true);
              }}
              className="min-h-11 shrink-0 bg-blue-600 text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-blue-700 transition-colors shadow-lg shadow-blue-100 text-sm"
            >
              {isAdding || isEditing ? (
                <><X className="w-4 h-4" /> Cancelar</>
              ) : (
                <><Plus className="w-4 h-4" /> Nuevo</>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:max-w-xl">
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 sm:px-4 sm:py-3">
            <p className="text-xs font-semibold text-blue-600">Productos</p>
            <p className="mt-1 text-xs font-bold text-blue-950 sm:text-sm">
              {products.length} usados · {plan.products === null ? "Ilimitados" : `${Math.max(0, plan.products - products.length)} disponibles`}
            </p>
            {plan.products !== null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-blue-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.min(100, products.length / plan.products * 100)}%` }} /></div>}
          </div>
          <div className="rounded-xl border border-violet-100 bg-violet-50 px-3 py-2 sm:px-4 sm:py-3">
            <p className="text-xs font-semibold text-violet-600">Categorías</p>
            <p className="mt-1 text-xs font-bold text-violet-950 sm:text-sm">
              {categories.length} usadas · {plan.categories === null ? "Ilimitadas" : `${Math.max(0, plan.categories - categories.length)} disponibles`}
            </p>
            {plan.categories !== null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-violet-100"><div className="h-full rounded-full bg-violet-600" style={{ width: `${Math.min(100, categories.length / plan.categories * 100)}%` }} /></div>}
          </div>
        </div>

        {headerAction && <div className="flex flex-wrap gap-2">{headerAction}</div>}

        <details className="group/tools rounded-2xl border border-slate-200 bg-white">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal className="h-4 w-4" />
            Herramientas de productos
            <ChevronDown className="ml-auto h-4 w-4 transition-transform group-open/tools:rotate-180" />
          </summary>
          <div className="space-y-3 border-t border-slate-100 p-3">
            <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 sm:flex sm:flex-wrap sm:items-center">


              <button
                onClick={() => plan.excel ? excelInputRef.current?.click() : window.alert("La importación por Excel está disponible en Premium.")}
                className="min-h-11 w-full sm:w-auto flex items-center justify-center gap-2 border border-slate-200 bg-white text-slate-700 px-3 py-2 rounded-xl text-sm hover:bg-slate-50 transition-colors"
                title="Importar productos desde Excel (.xlsx)"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Importar Excel{!plan.excel ? " · Premium" : ""}</span>
              </button>

              <button
                onClick={() => plan.excel ? handleExportExcel() : window.alert("La exportación a Excel está disponible en Premium.")}
                disabled={!products.length}
                className="min-h-11 w-full sm:w-auto flex items-center justify-center gap-2 border border-slate-200 bg-white text-slate-700 px-3 py-2 rounded-xl text-sm hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Exportar todos los productos a Excel"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Exportar Excel{!plan.excel ? " · Premium" : ""}</span>
              </button>

              <button
                onClick={handleAutoOrganizeByCategory}
                disabled={!products.length}
                className="min-h-11 w-full sm:w-auto flex items-center justify-center gap-2 border border-slate-200 bg-white text-slate-700 px-3 py-2 rounded-xl text-sm hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Agrupar todos los productos por categoría automáticamente"
              >
                <Tag className="w-4 h-4" />
                <span>Organizar por categoría</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const prompt = allProductCount
                    ? `¿Eliminar los ${allProductCount} productos?\n\nSe borrarán definitivamente de la base de datos y sus imágenes de R2. Esta acción no se puede deshacer.`
                    : "¿Reintentar la limpieza de todas las imágenes de productos en R2?";
                  if (!window.confirm(prompt)) return;
                  setIsRemovingAll(true);
                  try {
                    const removed = await onRemoveAll();
                    if (removed !== false) {
                      setCategoryFilter("__ALL__");
                      setSearchTerm("");
                      resetForm();
                    }
                  } finally {
                    setIsRemovingAll(false);
                  }
                }}
                disabled={isRemovingAll}
                className="order-last min-h-11 w-full min-[380px]:col-span-2 sm:w-auto flex items-center justify-center gap-2 border border-red-200 bg-white text-red-600 px-3 py-2 rounded-xl text-sm hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Eliminar definitivamente todos los productos y sus imágenes"
              >
                {isRemovingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                <span>{isRemovingAll ? "Eliminando..." : !allProductCount ? "Eliminar todos" : "Eliminar todos"}</span>
              </button>

              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={handleExcelFileChange}
              />

              {(onDownloadPdfAll || onDownloadPdfByCategory) && (
                <div className="col-span-2 hidden sm:flex items-center gap-2">
                  {onDownloadPdfAll && (
                    <button
                      onClick={onDownloadPdfAll}
                      className="bg-slate-900 text-white px-3 py-2 rounded-xl text-sm hover:bg-slate-800"
                    >
                      PDF (Todo)
                    </button>
                  )}

                  {onDownloadPdfByCategory && (
                    <div className="relative">
                      <select
                        className="bg-white border border-slate-200 px-3 py-2 rounded-xl text-sm"
                        value={categoryFilter}
                        onChange={(e) => setCategoryFilter(e.target.value)}
                      >
                        <option value="__ALL__">Todas</option>

                        {categories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>

                      <button
                        disabled={categoryFilter === "__ALL__"}
                        onClick={() => {
                          if (categoryFilter !== "__ALL__") {
                            onDownloadPdfByCategory(categoryFilter);
                          }
                        }}
                        className="ml-2 bg-blue-600 text-white px-3 py-2 rounded-xl text-sm hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        PDF (Categoría)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            {products.length > PRODUCTS_PER_PAGE && (
              <div className={`flex flex-col gap-3 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${
                showAllForOrdering
                  ? "border-blue-300 bg-blue-50"
                  : "border-slate-200 bg-white"
              }`}>
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    {showAllForOrdering
                      ? `Ordenando los ${totalProducts} productos en una sola vista`
                      : "¿Necesitas mover productos entre páginas?"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {showAllForOrdering
                      ? "Arrastra cualquier producto a la posición que quieras. El orden se guarda automáticamente."
                      : "Muestra todos los productos juntos para ordenarlos libremente."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (showAllForOrdering) {
                      setShowAllForOrdering(false);
                      setCurrentPage(1);
                      return;
                    }

                    setCategoryFilter("__ALL__");
                    setSearchTerm("");
                    setCurrentPage(1);
                    setShowAllForOrdering(true);
                  }}
                  className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition ${
                    showAllForOrdering
                      ? "border border-blue-200 bg-white text-blue-700 hover:bg-blue-100"
                      : "bg-blue-600 text-white shadow-sm hover:bg-blue-700"
                  }`}
                >
                  <GripVertical className="h-4 w-4" />
                  {showAllForOrdering ? "Volver a la paginación" : `Ordenar todos (${products.length})`}
                </button>
              </div>
            )}

          </div>
        </details>
      </div>

      {/* Filtro de categoría + buscador */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="order-2 flex min-h-11 min-w-0 items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 sm:order-1">
          <Tag className="w-4 h-4 text-slate-500" />

          <select
            aria-label="Filtrar por categoría"
            className="min-w-0 w-full outline-none text-base sm:text-sm bg-transparent"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            disabled={!!searchTerm.trim()}
            title={
              searchTerm.trim()
                ? "El buscador está activo y busca en todos los productos"
                : "Filtrar por categoría"
            }
          >
            <option value="__ALL__">Todas las categorías</option>

            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="order-1 flex min-h-11 min-w-0 flex-1 items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500 sm:order-2">
          <Search className="w-4 h-4 text-slate-400" />

          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            aria-label="Buscar productos por nombre, SKU, categoría, descripción o precio"
            placeholder="Buscar productos o SKU…"
            className="min-w-0 w-full outline-none text-base sm:text-sm bg-transparent"
          />

          {searchTerm.trim() && (
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              className="text-slate-400 hover:text-slate-600"
              title="Limpiar búsqueda"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {categoryFilter !== "__ALL__" && !searchTerm.trim() && (
          <button
            className="order-3 min-h-11 text-left text-sm text-slate-600 hover:underline"
            onClick={() => setCategoryFilter("__ALL__")}
          >
            Limpiar filtro
          </button>
        )}

        {searchTerm.trim() && (
          <p className="order-3 w-full text-xs text-blue-600">
            Buscando en todos los productos, sin importar la categoría.
          </p>
        )}
      </div>

      {/* Modal preview de Excel */}
      <AnimatePresence>
        {excelPreview && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4"
            onClick={() => {
              if (!importingExcel) setExcelPreview(null);
            }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
                <div>
                  <h3 className="font-bold text-lg text-slate-900 flex items-center gap-2">
                    <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                    Importar desde Excel
                  </h3>

                  <p className="text-xs text-slate-400 mt-0.5">
                    {excelPreview.fileName}
                  </p>
                </div>

                <button
                  onClick={() => setExcelPreview(null)}
                  disabled={importingExcel}
                  aria-label="Cerrar importación"
                  className="p-2 rounded-full hover:bg-slate-100 text-slate-500 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-6 py-3 bg-emerald-50 border-b border-emerald-100 flex items-center gap-3">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 font-bold text-sm">
                  {excelPreview.mapped.length}
                </span>

                <p className="text-sm text-emerald-800">
                  productos encontrados listos para importar.
                  {excelPreview.rows.length - excelPreview.mapped.length > 0 && (
                    <span className="text-amber-700 ml-1">
                      ({excelPreview.rows.length - excelPreview.mapped.length} filas
                      sin nombre ignoradas)
                    </span>
                  )}
                </p>
              </div>

              <div className="overflow-auto flex-1 px-2 py-2">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-left">
                      <th className="px-3 py-2 font-semibold text-slate-600 rounded-tl-lg">
                        Nombre
                      </th>
                      <th className="px-3 py-2 font-semibold text-slate-600">
                        SKU
                      </th>
                      <th className="px-3 py-2 font-semibold text-slate-600">
                        Categoría
                      </th>
                      <th className="px-3 py-2 font-semibold text-slate-600">
                        Precio
                      </th>
                      <th className="px-3 py-2 font-semibold text-slate-600 rounded-tr-lg">
                        Stock
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {excelPreview.mapped.slice(0, 50).map((p, i) => (
                      <tr
                        key={i}
                        className="border-t border-slate-100 hover:bg-slate-50 transition-colors"
                      >
                        <td className="px-3 py-2 text-slate-900 font-medium max-w-[180px] truncate">
                          {p.name}
                        </td>

                        <td className="px-3 py-2 text-slate-500 max-w-[120px] truncate">
                          {(p as any).sku || (
                            <span className="text-slate-300 italic">—</span>
                          )}
                        </td>

                        <td className="px-3 py-2 text-slate-500 max-w-[120px] truncate">
                          {getProductCategories(p).join(" · ") || (
                            <span className="text-slate-300 italic">—</span>
                          )}
                        </td>

                        <td className="px-3 py-2 text-blue-600 font-semibold whitespace-nowrap">
                          {p.price !== undefined
                            ? `$${Number(p.price).toLocaleString("es-CO")}`
                            : "—"}
                        </td>

                        <td className="px-3 py-2 text-slate-500">
                          {p.quantity ?? 0}
                        </td>
                      </tr>
                    ))}

                    {excelPreview.mapped.length > 50 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-3 py-2 text-center text-xs text-slate-400 italic"
                        >
                          … y {excelPreview.mapped.length - 50} más
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-6 py-3 bg-slate-50 border-t border-slate-100">
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  <span className="font-semibold text-slate-500">
                    Columnas detectadas automáticamente:
                  </span>{" "}
                  id, sku/codigo_sku/codigo, nombre/name, precio/price,
                  originalPrice/precio_anterior, descripcion, categoria (separa varias con ;),
                  cantidad/stock, imagen/image/Imágenes URLs, imageId, order,
                  featured/destacado y hidden/oculto.
                </p>
              </div>

              {excelImportStatus !== "idle" && (
                <div
                  className={`px-6 py-4 border-t ${
                    excelImportStatus === "error"
                      ? "bg-red-50 border-red-100"
                      : excelImportStatus === "success"
                        ? "bg-emerald-50 border-emerald-100"
                        : "bg-blue-50 border-blue-100"
                  }`}
                  aria-live="polite"
                >
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <div className="flex min-w-0 items-center gap-2 font-semibold">
                      {excelImportStatus === "importing" && (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
                      )}
                      {excelImportStatus === "success" && (
                        <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                      )}
                      {excelImportStatus === "error" && (
                        <X className="h-4 w-4 shrink-0 text-red-600" />
                      )}
                      <span
                        className={
                          excelImportStatus === "error"
                            ? "text-red-800"
                            : excelImportStatus === "success"
                              ? "text-emerald-800"
                              : "truncate text-blue-800"
                        }
                      >
                        {excelImportStatus === "error"
                          ? excelImportError
                          : excelImportStatus === "success"
                            ? `Importación completada: ${excelImportProgress.total} productos guardados.`
                            : `Importando ${excelImportProgress.completed + 1} de ${excelImportProgress.total}: ${excelImportProgress.currentProduct}`}
                      </span>
                    </div>
                    {excelImportStatus !== "error" && (
                      <span className="shrink-0 font-bold tabular-nums text-slate-700">
                        {excelImportStatus === "success"
                          ? "100%"
                          : `${Math.round(
                              (excelImportProgress.completed /
                                Math.max(1, excelImportProgress.total)) *
                                100
                            )}%`}
                      </span>
                    )}
                  </div>

                  {excelImportStatus !== "error" && (
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-white/80"
                      role="progressbar"
                      aria-label="Progreso de importación"
                      aria-valuemin={0}
                      aria-valuemax={excelImportProgress.total}
                      aria-valuenow={excelImportProgress.completed}
                    >
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          excelImportStatus === "success" ? "bg-emerald-500" : "bg-blue-600"
                        }`}
                        style={{
                          width: `${
                            excelImportStatus === "success"
                              ? 100
                              : (excelImportProgress.completed /
                                  Math.max(1, excelImportProgress.total)) *
                                100
                          }%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-3 px-6 py-4 border-t border-slate-100">
                <button
                  onClick={() => setExcelPreview(null)}
                  disabled={importingExcel}
                  className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancelar
                </button>

                <button
                  onClick={handleConfirmExcelImport}
                  disabled={importingExcel}
                  className="flex-1 h-11 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {importingExcel ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Importando…
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      {excelImportStatus === "error" ? "Reintentar importación" : `Importar ${excelPreview.mapped.length} productos`}
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Form agregar/editar */}
      <AnimatePresence>
        {(isAdding || isEditing) && (
          <motion.div
            ref={formRef}
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-white p-6 rounded-2xl shadow-sm border-2 border-blue-500 space-y-4"
          >
            <div>
              <h3 className="font-bold text-lg text-blue-900">{isEditing ? "Editar producto" : "Crear producto"}</h3>
              <p className="mt-1 text-sm text-slate-500">Completa la información una sola vez. Podrás reutilizar este producto en todos tus catálogos.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-4">
                <input
                  type="text"
                  placeholder="Nombre del producto"
                  value={formData.name}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                />

                <input
                  type="text"
                  placeholder="Código SKU"
                  value={formData.sku}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, sku: e.target.value }))
                  }
                  className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                />

                {/* Categorías */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">
                    Categorías
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {formData.categories.map((name) => <button key={name} type="button" aria-label={`Quitar categoría ${name}`} onClick={() => setFormData((prev) => ({ ...prev, category: "", categories: prev.categories.filter((c) => c !== name) }))} className="rounded-full bg-blue-50 px-3 py-1 text-xs text-blue-700">{name} ×</button>)}
                  </div>

                  <div className="flex gap-2 flex-wrap">
                    {categoryMode === "select" ? (
                      <>
                        <select
                          className="flex-1 min-w-[220px] px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                          value={formData.category}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              category: e.target.value,
                              categories: getProductCategories({ categories: [...prev.categories, e.target.value] }),
                            }))
                          }
                        >
                          <option value="">Agregar categoría…</option>

                          {Array.from(new Set([...categories, ...formData.categories])).map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => {
                            setCategoryMode("new");
                            setNewCategory("");
                            setIsRenamingCategory(false);
                            setRenameCategoryValue("");
                            setFormData((prev) => ({ ...prev, category: "" }));
                          }}
                          className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm hover:bg-slate-50"
                        >
                          + Nueva
                        </button>

                        {!!formData.category.trim() && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setIsRenamingCategory((prev) => !prev);
                                setRenameCategoryValue(
                                  (formData.category || "").trim()
                                );
                              }}
                              className="px-4 py-2 rounded-xl border border-amber-200 bg-amber-50 text-sm hover:bg-amber-100"
                            >
                              Renombrar
                            </button>

                            <button
                              type="button"
                              onClick={handleDeleteCurrentCategory}
                              className="px-4 py-2 rounded-xl border border-red-200 bg-red-50 text-sm text-red-600 hover:bg-red-100"
                            >
                              Eliminar
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <input
                          autoFocus
                          type="text"
                          placeholder="Escribe la nueva categoría"
                          value={newCategory}
                          onChange={(e) => setNewCategory(e.target.value)}
                          className="flex-1 px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                        />

                        <button type="button" disabled={!newCategory.trim()} onClick={() => {
                          setFormData((prev) => ({ ...prev, ...categoryFields([...prev.categories, newCategory]) }));
                          setCategoryMode("select"); setNewCategory("");
                        }} className="rounded-xl bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">Agregar</button>
                        <button
                          type="button"
                          onClick={() => {
                            setCategoryMode("select");
                            setNewCategory("");
                          }}
                          className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm hover:bg-slate-50"
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                  </div>

                  {categoryMode === "select" &&
                    isRenamingCategory &&
                    !!formData.category.trim() && (
                      <div className="flex gap-2 mt-2 flex-wrap">
                        <input
                          type="text"
                          value={renameCategoryValue}
                          onChange={(e) =>
                            setRenameCategoryValue(e.target.value)
                          }
                          placeholder="Nuevo nombre de categoría"
                          className="flex-1 min-w-[220px] px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-amber-500"
                        />

                        <button
                          type="button"
                          onClick={handleRenameCategory}
                          disabled={!renameCategoryValue.trim()}
                          className="px-4 py-2 rounded-xl bg-amber-500 text-white text-sm hover:bg-amber-600 disabled:opacity-50"
                        >
                          Guardar nombre
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIsRenamingCategory(false);
                            setRenameCategoryValue("");
                          }}
                          className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm hover:bg-slate-50"
                        >
                          Cancelar
                        </button>
                      </div>
                    )}

                  <p className="text-[11px] text-slate-400">
                    Puedes agregar varias categorías. Quita una del producto con ×; renombrar o eliminar afecta a todos los productos.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-700" htmlFor="retail-price">Precio de venta <span className="font-normal text-slate-400">· general</span></label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">$</span>
                    <input id="retail-price" type="number" min={0} step="0.01" placeholder="Precio de venta" value={formData.price} onChange={(e) => setFormData((prev) => ({ ...prev, price: e.target.value }))} className="w-full rounded-xl border border-slate-200 py-2 pl-8 pr-4 outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                </div>

                {(onSaveAudience || audiences.length > 0) && <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/30 p-4 md:col-span-2">
                  <h3 className="text-sm font-semibold text-slate-800">Precios y descuentos por público</h3>
                  <p className="text-xs text-slate-500">Deja el precio de venta vacío para usar el general. Con precio personalizado, agrega un precio anterior mayor para mostrar el descuento; sin él, no hay descuento. Sin personalizaciones se usan los valores generales.</p>
                  {audiences.map(a => {
                    const sale = formData.audiencePrices[a.id] === "" || formData.audiencePrices[a.id] == null ? Number(formData.price) : Number(formData.audiencePrices[a.id]);
                    const previous = formData.audienceOriginalPrices[a.id];
                    const discount = previous ? getDiscountPercent(sale, Number(previous)) : null;
                    return <div key={a.id} className="space-y-2 rounded-xl border border-blue-100 bg-white p-3">
                      <p className="text-sm font-semibold">{a.name}{selectedAudienceId === a.id ? " · Seleccionado" : ""}</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-xs text-slate-600" htmlFor={'audience-' + a.id}>Precio de venta<input id={'audience-' + a.id} type="number" min={0} step="0.01" placeholder="Precio general" value={formData.audiencePrices[a.id] ?? ""} onChange={e => setFormData(prev => ({ ...prev, audiencePrices: { ...prev.audiencePrices, [a.id]: e.target.value } }))} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
                        <label className="text-xs text-slate-600" htmlFor={'audience-original-' + a.id}>Precio anterior (opcional)<input id={'audience-original-' + a.id} type="number" min={0} step="0.01" placeholder="Sin descuento personalizado" value={previous ?? ""} onChange={e => setFormData(prev => ({ ...prev, audienceOriginalPrices: { ...prev.audienceOriginalPrices, [a.id]: e.target.value } }))} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
                      </div>
                      {discount !== null && <p className="text-xs text-emerald-700">{formatCurrency(sale, currency)} · Descuento {discount}%</p>}
                    </div>;
                  })}
                  {onSaveAudience && <PriceAudienceManager audiences={audiences} onSave={onSaveAudience} />}
                </div>}

                <div className="space-y-2">
                  <label className="block text-sm font-semibold text-slate-700" htmlFor="previous-price">Precio anterior <span className="font-normal text-slate-400">· descuento opcional</span></label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">
                      $
                    </span>

                    <input
                      id="previous-price"
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="Precio anterior (opcional)"
                      value={formData.originalPrice}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          originalPrice: e.target.value,
                        }))
                      }
                      className="w-full pl-8 pr-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                    {formData.originalPrice.trim() === "" ? (
                      <span className="text-slate-500">
                        Puedes dejar este campo vacío si el producto no tiene
                        descuento.
                      </span>
                    ) : previewDiscount !== null ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-slate-500 line-through">
                          {formatCurrency(previewOriginalPrice, currency)}
                        </span>

                        <span className="font-semibold text-blue-600">
                          {formatCurrency(previewPrice, currency)}
                        </span>

                        <span className="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                          -{previewDiscount}%
                        </span>
                      </div>
                    ) : (
                      <span className="text-amber-700">
                        El precio anterior debe ser mayor que el precio actual
                        para mostrar descuento.
                      </span>
                    )}
                  </div>
                </div>

                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="Stock disponible"
                    value={formData.quantity}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        quantity: e.target.value,
                      }))
                    }
                    className="w-full px-4 py-2 rounded-xl border border-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <input
                    id="featured"
                    type="checkbox"
                    checked={!!formData.featured}
                    disabled={!plan.premiumProductTools}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        featured: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 text-blue-600"
                  />

                  <label
                    htmlFor="featured"
                    className="text-sm text-slate-700 font-medium"
                  >
                    Marcar como destacado ⭐ {!plan.premiumProductTools && "(Premium)"}
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    id="hidden"
                    type="checkbox"
                    checked={!!formData.hidden}
                    disabled={!plan.premiumProductTools}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        hidden: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 text-red-600"
                  />

                  <label
                    htmlFor="hidden"
                    className="text-sm text-slate-700 font-medium"
                  >
                    Ocultar producto 👁️‍🗨️ {!plan.premiumProductTools && "(Premium)"}
                  </label>
                </div>

                <RichTextEditor
                  value={formData.description}
                  onChange={(html) =>
                    setFormData((prev) => ({ ...prev, description: html }))
                  }
                  placeholder="Descripción (opcional)"
                />
              </div>

              {/* Imagen */}
              <div className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 rounded-xl p-4 hover:border-blue-400 transition-colors cursor-pointer relative bg-slate-50 min-h-[200px]">
                {imagePreview ? (
                  <div className="relative w-full h-full flex flex-col items-center">
                    <img
                      src={imagePreview}
                      alt="Preview"
                      className="w-full h-40 object-contain rounded-lg mb-2"
                    />

                    <button
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          image: "",
                          imageId: "",
                        }));
                        setImagePreview("");
                      }}
                      className="text-xs text-red-500 hover:underline"
                    >
                      Quitar imagen
                    </button>
                  </div>
                ) : (
                  <label className="w-full h-full flex flex-col items-center justify-center cursor-pointer">
                    <ImageIcon className="w-10 h-10 text-slate-300 mb-2" />

                    <span className="text-sm text-slate-500">
                      Añadir foto del producto
                    </span>

                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleImageChange}
                    />
                  </label>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !formData.name || !formData.price}
              className="w-full bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
            >
              {isSaving ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isEditing ? (
                <Check className="w-5 h-5" />
              ) : (
                <Plus className="w-5 h-5" />
              )}
              {isSaving ? "Guardando..." : isEditing ? "Guardar Cambios" : "Crear Producto"}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {renderPagination()}

      {/* Grid de productos */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={displayedProducts.map((p) => p.id)}
          strategy={rectSortingStrategy}
        >
          {totalProducts > 0 && (
            <p className="text-xs text-slate-400 mb-2">
              Arrastra el ícono <span className="font-semibold">☰</span> para
              {showAllForOrdering
                ? " colocar cualquier producto en la posición que quieras."
                : " ordenar los productos visibles en esta página."}
            </p>
          )}

          <div className="mx-auto grid w-full grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <AnimatePresence mode="popLayout">
              {displayedProducts.map((product) => {
                const originalPrice =
                  typeof (product as any).originalPrice === "number"
                    ? (product as any).originalPrice
                    : undefined;

                const discount = getDiscountPercent(product.price, originalPrice);
                const productSku = ((product as any).sku || "").toString().trim();

                return (
                  <SortableCard key={product.id} id={product.id}>
                    {({ dragListeners, dragAttributes, isDragging }) => (
                      <motion.div
                        layout
                        layoutId={product.id}
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.98 }}
                        transition={{ duration: 0.15 }}
                        className={`bg-white rounded-2xl p-3 pt-14 sm:p-4 sm:pt-14 ${product.hidden ? "opacity-40 grayscale" : ""
                          } shadow-sm border group relative transition-all ${editingId === product.id
                            ? "border-blue-500 ring-2 ring-blue-50"
                            : "border-slate-100"
                          }`}
                      >
                        <button
                          type="button"
                          title="Arrastra para ordenar"
                          aria-label={`Ordenar ${product.name}`}
                          style={{ touchAction: "none" }}
                          className={`absolute top-2 left-2 z-10 p-3 rounded-full
                            bg-white/90 backdrop-blur border
                            text-slate-500 hover:text-slate-700 hover:bg-slate-100
                            cursor-grab active:cursor-grabbing transition
                            ${isDragging
                              ? "ring-2 ring-blue-300"
                              : "border-slate-200"
                            }`}
                          {...dragAttributes}
                          {...dragListeners}
                        >
                          <GripVertical className="w-4 h-4" />
                        </button>

                        <div className="absolute top-2 right-2 flex gap-1 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity z-10">
                          <button
                            onClick={() => handleOpenEdit(product)}
                            aria-label={`Editar ${product.name}`}
                            className="bg-blue-50 text-blue-600 p-3 rounded-full shadow-sm border border-blue-200 hover:bg-blue-200"
                            title="Editar"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => onRemove(product.id)}
                            aria-label={`Eliminar ${product.name}`}
                            className="bg-white text-red-600 p-3 rounded-full shadow-sm border border-red-200 hover:bg-red-200"
                            title="Eliminar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex gap-4 items-center">
                          <div className="w-20 h-20 bg-slate-100 rounded-xl overflow-hidden flex-shrink-0 relative">
                            {product.hidden && (
                              <div className="absolute top-2 left-2 text-[11px] bg-slate-700 text-white px-2 py-1 rounded-full">
                                Oculto
                              </div>
                            )}

                            {product.image || product.imageId || product.imageUnavailable ? (
                              <ProductThumb
                                product={product}
                                className="max-w-full max-h-full object-contain block"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-slate-50 text-slate-300">
                                <span className="text-[10px] font-bold text-center leading-tight px-1">
                                  Sin foto
                                </span>
                              </div>
                            )}

                            {product.featured && (
                              <div
                                title="Producto destacado"
                                className="absolute top-1 right-1 z-10 flex items-center justify-center w-4 h-4 rounded-full bg-yellow-400 text-white shadow-md ring-2 ring-white"
                              >
                                <span className="text-sm leading-none">★</span>
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-sm leading-snug text-slate-900 line-clamp-2 break-words">
                              {product.name}
                            </h3>

                            {productSku && (
                              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                SKU:{" "}
                                <span className="font-semibold text-slate-700">
                                  {productSku}
                                </span>
                              </p>
                            )}

                            {getProductCategories(product).length ? (
                              <div className="mt-1 inline-flex max-w-full items-center gap-1 text-[11px] text-slate-600 bg-slate-100 px-2 py-1 rounded-full">
                                <Tag className="w-3 h-3" />
                                <span className="truncate">{getProductCategories(product).join(" · ")}</span>
                              </div>
                            ) : (
                              <div className="mt-1 text-[11px] text-slate-400">
                                Sin categoría
                              </div>
                            )}

                            <div className="mt-1">
                              {discount !== null && originalPrice ? (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <span className="text-xs text-slate-400 line-through">
                                    {formatCurrency(originalPrice, currency)}
                                  </span>

                                  <p className="text-blue-600 font-semibold">
                                    {formatCurrency(product.price, currency)}
                                  </p>
                                </div>
                              ) : (
                                <p className="text-blue-600 font-semibold">
                                  {formatCurrency(product.price, currency)}
                                </p>
                              )}
                            </div>


                            <p className="text-xs text-slate-500 mt-1">
                              Cantidad:{" "}
                              <span className="font-semibold">
                                {product.quantity ?? 0}
                              </span>
                            </p>

                            <div
                              className="text-xs text-slate-500 line-clamp-2 mt-1 prose prose-sm max-w-none"
                              dangerouslySetInnerHTML={{
                                __html:
                                  product.description || "<p>Sin descripción</p>",
                              }}
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </SortableCard>
                );
              })}
            </AnimatePresence>

            {orderedProducts.length === 0 && !isAdding && !isEditing && (
              <div className="col-span-full py-20 text-center bg-white rounded-2xl border-2 border-dashed border-slate-200">
                <Package className="w-12 h-12 text-slate-200 mx-auto mb-4" />

                <p className="text-slate-400">
                  {searchTerm.trim()
                    ? "No se encontraron productos con esa búsqueda."
                    : categoryFilter === "__ALL__"
                      ? "Aún no tienes productos. ¡Agrega el primero!"
                      : "No hay productos en esta categoría."}
                </p>
              </div>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {renderPagination()}
    </div>
  );
};
