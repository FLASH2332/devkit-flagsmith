from flagsmith_client import is_feature_enabled


def search(query: str) -> list[str]:
    if is_feature_enabled("search_v2"):
        return vector_search(query)
    return keyword_search(query)


def vector_search(query: str) -> list[str]:
    return []


def keyword_search(query: str) -> list[str]:
    return []
