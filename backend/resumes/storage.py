from django.core.files.storage import FileSystemStorage
from django.utils.deconstruct import deconstructible


@deconstructible
class PrivateResumeStorage(FileSystemStorage):
    def __init__(self):
        super().__init__(base_url=None)

    def url(self, name):
        raise NotImplementedError("Resume files do not have public URLs.")
